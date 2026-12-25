// Portable builds, DIM interoperability and sharing (loadoutio.js, Task 05B). Run: node tests/interop_tests.js
// (tests/e2e_interop_unit.py runs it in CI). DIM fixtures in tests/fixtures/interop are DIM's own test links at a
// pinned revision and one live public share answer, sanitized (instance ids replaced). Everything else is synthetic.
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..'), FX = path.join(__dirname, 'fixtures', 'interop');
const mk = s => ({ getItem: k => (k in s ? s[k] : null), setItem: (k, v) => { s[k] = String(v); }, removeItem: k => { delete s[k]; } });
const ctx = { window: {}, localStorage: mk({}), sessionStorage: mk({}), console, addEventListener: () => {}, crypto: require('crypto').webcrypto, Date, JSON, Math,
  TextEncoder, TextDecoder, URL, URLSearchParams, CompressionStream: globalThis.CompressionStream, DecompressionStream: globalThis.DecompressionStream, btoa, atob, AbortController, setTimeout, clearTimeout, Uint8Array };
ctx.window = ctx; vm.createContext(ctx);
for (const f of ['rating.js', 'rollengine.js', 'weaponeval.js', 'weaponview.js', 'armorview.js', 'loadouts.js', 'loadoutio.js']) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx);
const L = ctx.Loadouts, IO = ctx.LoadoutIO;
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c){ pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, x !== undefined ? JSON.stringify(x).slice(0, 400) : ''); } };
const throws = (fn, re) => { try { fn(); return false; } catch (e){ return re ? re.test(e.message) : true; } };
const athrows = async (fn, re) => { try { await fn(); return ''; } catch (e){ return re.test(e.message) ? 'ok' : e.message; } };
const fx = f => fs.readFileSync(path.join(FX, f), 'utf8').trim();
const J = o => JSON.stringify(o);

// a small manifest: hash -> {n, b (bucket), tier, c}
const SUB = 3284755031, K = 1498876634, E = 2465295065, P = 953998645, HELM = 3448274439, ARMS = 3551918588, CHEST = 14239492, LEGS = 20886954, CLS = 1585787867, GHOST = 4023194814, EMBLEM = 4274335291;
const defs = {
  1001: { n: 'Dawnblade', b: SUB, tier: 5, c: 2 }, 2001: { n: 'Fatebringer', b: K, tier: 5 }, 2011: { n: 'Fatebringer', b: K, tier: 5 }, 2002: { n: 'Riptide', b: E, tier: 5 },
  2003: { n: 'Gjallarhorn', b: P, tier: 6 }, 3001: { n: 'Warlock Helm', b: HELM, tier: 5, c: 2 }, 3006: { n: 'Sunbracers', b: ARMS, tier: 6, c: 2 }, 4001: { n: 'Ghost Shell', b: GHOST, tier: 5 },
  9001: { n: 'Emblem', b: EMBLEM, tier: 5 }, 2932390016: { n: 'Prismatic', b: SUB, tier: 5, c: 0 } };
const ACCT = { membershipType: 3, membershipId: '4611686018400000042' };
const plugCat = h => ({ 5001: 'warlock.solar.supers', 5002: 'warlock.solar.aspects', 5003: 'shared.solar.fragments', 5004: 'warlock.solar.class_abilities' })[h] || '';
// the recipient's read (Loadouts.snapshot shape)
const snap = { items: {
    K1: { id: 'K1', hash: 2001, name: 'Fatebringer', loc: 'Vault', power: 550, tier: 4, bucket: K }, K2: { id: 'K2', hash: 2001, name: 'Fatebringer', loc: 'Warlock', power: 560, tier: 5, bucket: K, equipped: true },
    K3: { id: 'K3', hash: 2011, name: 'Fatebringer', loc: 'Vault', power: 540, tier: 2, bucket: K }, H1: { id: 'H1', hash: 3001, name: 'Warlock Helm', loc: 'Vault', bucket: HELM },
    S1: { id: 'S1', hash: 1001, name: 'Dawnblade', bucket: SUB } },
  sockets: { K1: [8001, 8002, 8003], K2: [8001, 8009], H1: [6001] }, game: {}, chars: [] };

(async () => {
  console.log('1. safe JSON: size, depth, prototype pollution, numbers');
  ok(throws(() => IO.safeParse('x'.repeat(IO.LIMITS.paste + 1)), /Too large/), 'oversized text refused before parsing');
  ok(throws(() => IO.safeParse('['.repeat(40) + ']'.repeat(40)), /Nested too deeply/), 'deep nesting refused');
  ok(throws(() => IO.safeParse('{"a":"' + 'y'.repeat(IO.LIMITS.string + 1) + '"}'), /too long/), 'a huge string refused');
  ok(throws(() => IO.safeParse('{bad json'), /Not valid JSON/), 'malformed JSON: plain reason, no crash');
  const pol = IO.safeParse('{"__proto__":{"polluted":1},"constructor":{"prototype":{"p":1}},"a":{"__proto__":{"x":1}}}');
  ok(!('polluted' in {}) && !Object.prototype.hasOwnProperty.call(pol, '__proto__') && !pol.constructor.prototype || pol.constructor === Object, '__proto__ / constructor keys dropped, Object.prototype untouched');
  ok(({}).x === undefined && ({}).polluted === undefined, 'no prototype pollution after a merge');
  Object.assign({}, pol, pol.a);
  ok(({}).x === undefined, 'still clean after Object.assign of parsed data');
  ok(J(IO.scrubSecrets({ a: 1, token: 'T', nested: { refresh_token: 'R', Authorization: 'Bearer x', keep: 'k' }, list: [{ apiKey: 'K' }] })) === '{"a":1,"nested":{"keep":"k"},"list":[{}]}', 'secrets dropped at any depth');

  console.log('2. DIM links: DIM\'s own test cases at the pinned revision');
  for (const s of ['dim.gg/4j5nz4q', 'https://dim.gg/4j5nz4q', 'https://dim.gg/4j5nz4q/', 'http://dim.gg/4j5nz4q/', 'https://dim.gg/4j5nz4q/Heart-of-Inmost-Light-Arc']) ok(IO.dimGGId(s) === '4j5nz4q', 'dim.gg link ' + s);
  ok(IO.dimGGId('dim.gg/4j5nz4qd9asdl') === '4j5nz4qd9asdl' && IO.dimGGId('dim.gg/4j5') === null, 'longer ids accepted, short ones refused (DIM rule)');
  ok(IO.dimGGId('4j5nz4q') === null, 'a bare share id is never fetched (only with the dim.gg host)');
  ok(IO.dimGGId('https://dim.gg.evil.com/4j5nz4q') === null && IO.dimGGId('https://evil.com/dim.gg/4j5nz4q') === null, 'look-alike hosts refused');
  ok(throws(() => IO.classifyLink('https://user:pw@app.destinyitemmanager.com/loadouts?loadout={}'), /user name/), 'credentials in a link refused');
  ok(throws(() => IO.classifyLink('https://evil.example/loadouts?loadout={}'), /not supported/), 'other hosts refused');
  ok(throws(() => IO.classifyLink('http://app.destinyitemmanager.com/loadouts?loadout={}'), /https/), 'DIM links must be https');
  ok(IO.classifyLink('javascript:alert(1)') === null, 'javascript: link is not a link we read');
  const simple = IO.classifyLink(fx('dim_url_simple.txt'));
  ok(simple.kind === 'dimurl' && simple.dim.name === 'Simple Loadout' && simple.dim.parameters.mods[0] === 2623485440, 'DIM generated link (beta host) decodes');
  const gr = IO.classifyLink(fx('dim_url_guardianreport.txt'));
  ok(gr.kind === 'dimurl' && gr.dim.parameters.mods.length === 13 && gr.dim.equipped.length === 5, 'guardian.report link (unencoded JSON) decodes');
  const ap = IO.classifyLink(fx('dim_url_d2ap.txt'));
  ok(ap.kind === 'dimurl' && ap.dim.id === 'd2ap' && ap.dim.parameters.statConstraints.length === 6, 'D2ArmorPicker link (account path) decodes');
  ok(IO.classifyLink('https://site.test/loadouts.html#share=1.abc', ['https://site.test']).kind === 'share', 'own share links recognized only for our origins');
  ok(throws(() => IO.classifyLink('https://other.test/loadouts.html#share=1.abc', ['https://site.test']), /not supported/), 'a share link on another origin is not ours');

  console.log('3. DIM Loadout -> template: fields kept, losses listed, ids never from public sources');
  const ctxD = { defs, account: ACCT, plugCategoryOf: plugCat, setName: h => h === 777 ? 'Iron Battalion' : '' };
  const dimLo = { id: 'abc-123', name: 'Solar <b>Well</b>', classType: 2, notes: 'Use with Well', clearSpace: true, futureTop: { membershipId: '4611686018499999999', keep: 1 },
    equipped: [{ id: '6917529000000000001', hash: 1001, socketOverrides: { 0: 5004, 2: 5001, 5: 5002, 7: 5003, 8: 2166136261 } }, { id: '6917529000000000002', hash: 2001, socketOverrides: { 3: 8001, 4: 8002 } },
      { hash: 3006 }, { hash: 9001, id: '6917529000000000003' }, { hash: 4001 }, { hash: 99999 }, { hash: 'bad' }],
    unequipped: [{ hash: 2002, craftedDate: 1700000000 }],
    parameters: { statConstraints: [{ statHash: 144602215, minStat: 100, maxStat: 200 }, { statHash: 2996146975, minTier: 5, maxTier: 10 }, { statHash: 1 }],
      mods: [6001, 6001, 6002], modsByBucket: { [HELM]: [7001], 1506418338: [7002] }, artifactUnlocks: { unlockedItemHashes: [801, 802], seasonNumber: 28 }, exoticArmorHash: 3006,
      setBonuses: { 777: 4 }, assumeArmorMasterwork: 3, clearArmor: true, clearWeapons: false, clearMods: true, query: 'is:weapon', autoStatMods: true, perks: [55] } };
  const pub = IO.fromDim(dimLo, ctxD, { source: 'dim.gg', format: 'dimgg', trust: false });
  const t = pub.tpl;
  ok(t.form === 'template' && t.account === null && t.cls === 2 && t.name === 'Solar <b>Well</b>' && t.notes === 'Use with Well', 'template, class, name kept as text (escaped when drawn), notes');
  ok(pub.ids.every(x => x === null) && pub.subId === null && pub.foreignIds === 3, 'public share: every instance id dropped and counted', pub.ids);
  ok(!J(pub).includes('6917529000000000001') && !J(t).includes('4611686018499999999'), 'no foreign instance or membership id anywhere in the entry');
  ok(t.subclass.hash === 1001 && t.subclass.super === 5001 && t.subclass.aspects.join() === '5002' && t.subclass.fragments.join() === '5003' && t.subclass.abilities.classAbility === 5004, 'subclass sorted by plug kind');
  ok(t.subclass.plugs.map(p => p.socket + ':' + p.hash).join() === '0:5004,2:5001,5:5002,7:5003', 'subclass socket positions kept, unset plug dropped');
  ok(t.items.find(x => x.slot === 'kinetic').plugs.map(p => p.socket + ':' + p.hash).join() === '3:8001,4:8002', 'weapon socket overrides kept as desired plugs');
  ok(t.items.find(x => x.slot === 'energy').equip === false && t.items.find(x => x.slot === 'energy').crafted === 1700000000, 'unequipped item and crafted date kept');
  ok(t.items.some(x => x.slot === 'ghost') && t.items.some(x => x.slot === 'unplaced' && x.hash === 99999), 'ghost placed; an item missing from the manifest kept, unplaced');
  ok(t.ext.dim.extraItems.length === 1 && t.ext.dim.extraItems[0].hash === 9001 && !('id' in t.ext.dim.extraItems[0]), 'emblem kept for a DIM export, without its id');
  ok(pub.warnings.some(w => /invalid hash/.test(w)), 'invalid hash reported');
  ok(t.stats.targets.Super.min === 100 && t.stats.targets.Super.max == null && t.stats.targets.Super.priority === 1, 'minStat / maxStat targets with their order');
  ok(t.stats.targets.Weapons.min === null && t.stats.targets.Weapons.legacy.minTier === 5 && pub.warnings.some(w => /Old tier targets/.test(w) && /Weapons tier 5/.test(w)), 'legacy tiers kept as tiers, never read as stat values');
  ok(pub.losses.some(w => /unknown stat/.test(w)), 'a target for an unknown stat is a listed loss');
  ok(J(t.mods) === '[6001,6001,6002]', 'repeated mods kept');
  ok(J(t.cosmetics.bySlot.helmet) === '[7001]' && J(t.ext.dim.modsByBucket) === '{"1506418338":[7002]}', 'bucket plugs: armor slots in cosmetics, others kept for DIM');
  ok(J(t.artifact) === '{"unlocked":[801,802],"season":28}' && t.known.artifact === 'manual', 'artifact perks and season');
  ok(t.exotic.armor === 3006 && t.setBonuses[0].hash === 777 && t.setBonuses[0].count === 4 && t.setBonuses[0].name === 'Iron Battalion', 'exotic choice and set bonus goal');
  ok(t.upgrades.masterworkArmor === true && t.ext.dim.assumeArmorMasterwork === 3, 'masterwork assumption');
  ok(J(t.ext.dim.inert) === '{"clearArmor":true,"clearWeapons":false,"clearMods":true,"clearSpace":true}' && pub.warnings.some(w => /kept inert/.test(w)), 'clear flags kept inert and called out');
  ok(t.ext.dim.parameters.query === 'is:weapon' && pub.unsupported.some(w => /query/.test(w)), 'unmapped DIM settings preserved and listed');
  ok(t.ext.dim.extra.futureTop.keep === 1 && !('membershipId' in t.ext.dim.extra.futureTop), 'unknown top level DIM fields kept, ids stripped');
  const mineDim = IO.fromDim(dimLo, ctxD, { source: 'link', format: 'dimurl', trust: true });
  ok(mineDim.ids[t.items.findIndex(x => x.slot === 'kinetic')] === '6917529000000000002' && mineDim.foreignIds === 0, 'a link that may be yours keeps ids for verification (not in the template)');
  ok(!J(mineDim.tpl).includes('6917529000000000002'), '...and the template itself still has none');

  console.log('4. pinned fixtures: DIM\'s own links and a live public share');
  const share = JSON.parse(fx('dim_share_response.json'));
  const r1 = IO.fromObject(share, { defs: {}, account: ACCT });
  ok(r1.entries.length === 1 && r1.entries[0].tpl.name === 'Heart of Inmost Light Arc' && r1.entries[0].tpl.cls === 0, 'live share answer reads (name, class)');
  ok(r1.entries[0].foreignIds === 13 && r1.entries[0].ids.every(x => !x), 'its 13 instance ids are another player\'s: all dropped');
  ok(r1.entries[0].tpl.mods.length === 19 && Object.keys(r1.entries[0].tpl.cosmetics.bySlot).length === 5, 'its 19 mods (repeats kept) and fashion for 5 armor pieces');
  const prism = IO.fromObject(share, { defs, account: ACCT }).entries[0];
  ok(prism.tpl.subclass && prism.tpl.subclass.hash === 2932390016 && prism.tpl.subclass.plugs.length === 11, 'with the manifest, its Prismatic subclass and 11 socket choices');
  const d2ap = IO.parseText(fx('dim_url_d2ap.txt'), { defs, account: ACCT });
  const at = d2ap.entries[0].tpl;
  ok(at.cls === 1 && Object.keys(at.stats.targets).length === 6 && at.stats.targets.Health.legacy.minTier === 10 && at.stats.targets.Health.min === null, 'D2ArmorPicker (old tiers): six targets kept as tiers');
  ok(at.exotic.armor === 2773056939 && at.upgrades.masterworkArmor === true, 'D2ArmorPicker exotic and masterwork assumption');
  const d2new = IO.fromDim({ id: 'd2ap', name: 'Solar: (X) D2ArmorPicker Loadout', classType: 2, parameters: { statConstraints: [{ statHash: 2996146975, minStat: 100, maxStat: 200 }, { statHash: 1735777505, minStat: 70, maxStat: 70 }], mods: [1], assumeArmorMasterwork: 1 }, equipped: [], unequipped: [], clearSpace: false }, ctxD, { format: 'dimurl', trust: true }).tpl;
  ok(d2new.stats.targets.Weapons.min === 100 && d2new.stats.targets.Grenade.min === 70 && d2new.stats.targets.Grenade.max === 70 && d2new.upgrades.masterworkArmor === false, 'D2ArmorPicker current links: minStat / maxStat');
  const gre = IO.parseText(fx('dim_url_guardianreport.txt'), { defs: {}, account: ACCT }).entries[0];
  ok(gre.tpl.mods.length === 13 && gre.tpl.items.length === 5, 'guardian.report link: 5 items and 13 mods');

  console.log('5. DIM data backup: loadouts only, profiles kept apart');
  const backup = { settings: { theme: 'dark' }, tags: [{ annotation: { id: '1', tag: 'junk' } }], itemHashTags: [], searches: [{}], triumphs: [{}],
    loadouts: [{ platformMembershipId: ACCT.membershipId, destinyVersion: 2, loadout: { id: 'm1', name: 'Mine', classType: 2, equipped: [{ id: 'K1', hash: 2001 }], unequipped: [] } },
      { platformMembershipId: '4611686018400000999', destinyVersion: 2, loadout: { id: 'o1', name: 'Other profile', classType: 1, equipped: [{ id: 'K2', hash: 2001 }], unequipped: [] } },
      { platformMembershipId: ACCT.membershipId, destinyVersion: 1, loadout: { id: 'd1', name: 'D1', classType: 1, equipped: [], unequipped: [] } }] };
  const rb = IO.fromObject(backup, { defs, account: ACCT });
  ok(rb.format === 'dimbackup' && rb.entries.length === 2, 'two Destiny 2 loadouts, the Destiny 1 one skipped');
  ok(rb.entries[0].selected && rb.entries[0].ids[0] === 'K1' && rb.entries[0].sameAccount === true, 'own profile: selected, ids kept for verification');
  ok(!rb.entries[1].selected && rb.entries[1].ids[0] === null && rb.entries[1].sameAccount === false, 'another profile: not selected, ids dropped');
  ok(rb.ignored.some(s => /DIM settings/.test(s) && /item tags/.test(s) && /searches/.test(s)) && rb.ignored.some(s => /Destiny 1/.test(s)), 'settings, tags, searches not imported, and said so');
  ok(!J(rb.entries).includes('dark') && !J(rb.entries).includes('junk'), 'no settings or tags in any entry');

  console.log('6. mapping to the recipient\'s gear');
  const mapE = IO.fromDim({ name: 'Map', classType: 2, equipped: [{ id: 'K2', hash: 2001, socketOverrides: { 3: 8001, 4: 8002 } }, { hash: 3001, socketOverrides: { 1: 6001 } }, { hash: 2003 }, { id: 'GONE', hash: 2002 }], unequipped: [] }, ctxD, { trust: true });
  const m1 = IO.resolve(mapE, snap, defs);
  ok(m1.rows[0].status === 'exact' && m1.rows[0].chosen === 'K2', 'own id with the same hash in this read: exact');
  ok(m1.rows[1].status === 'match' && m1.rows[1].cands[0].id === 'H1', 'helmet: you own it, desired plug present');
  ok(m1.rows[2].status === 'missing' && m1.rows[3].status === 'missing' && /not in your current read/.test(m1.rows[3].note), 'missing exotic and a gone copy: farm targets, noted');
  const pubE = IO.fromDim({ name: 'Pub', classType: 2, equipped: [{ id: 'K2', hash: 2001, socketOverrides: { 3: 8001, 4: 8002 } }], unequipped: [] }, ctxD, { trust: false });
  const m2 = IO.resolve(pubE, snap, defs);
  ok(m2.rows[0].status === 'match' && m2.rows[0].chosen === null, 'public share naming your own copy: never exact, never chosen for you');
  ok(m2.rows[0].cands.map(c => c.id).join() === 'K1,K2' && m2.rows[0].cands[0].full && !m2.rows[0].cands[1].full, 'candidates in a fixed order: full perk match first');
  const reE = IO.fromDim({ name: 'Re', classType: 3, equipped: [{ hash: 2011, socketOverrides: { 3: 8001 } }], unequipped: [] }, ctxD, {});
  const reSnap = { items: { K1: snap.items.K1 }, sockets: snap.sockets };
  ok(IO.resolve(reE, reSnap, defs).rows[0].status === 'reissue', 'reissue (same name, other hash): an alternative, not the item');
  ok(IO.resolve(reE, null, defs).rows[0].status === 'unknown', 'signed out: not compared');
  const savedT = IO.toSave(m2 && pubE, m2, 'template');
  ok(savedT.form === 'template' && L.exactIds(savedT).length === 0, 'saved as a template: protects nothing');
  const savedM = IO.toSave(mapE, m1, 'mapped', { account: ACCT, snap, choices: { 1: 'H1', 2: 'K1' } });
  ok(savedM.form === 'owned' && J(L.exactIds(savedM).sort()) === '["H1","K2"]', 'mapped: the exact copy plus the one you picked protect; a bogus pick is ignored', L.exactIds(savedM));
  ok(savedM.items[2].res === 'definition' && savedM.items[2].hash === 2003 && savedM.items[3].plugs !== undefined, 'missing items stay requirements with their desired plugs');
  ok(savedM.items[1].plugs.map(p => p.hash).join() === '6001' && J(savedM.items[1].sockets) === '[6001]', 'picked copy keeps the desired plugs and its own sockets apart');
  ok(throws(() => IO.toSave(mapE, m1, 'mapped', {}), /Sign in/), 'mapping needs the signed-in account');

  console.log('7. native formats: portable, multi, backup, restore, newer versions');
  const own = L.normalize({ name: 'Mine', cls: 2, notes: 'private note', tags: ['Raid'], account: ACCT, items: [{ slot: 'kinetic', hash: 2001, id: 'K2', sockets: [8001, 8009] }, { slot: 'helmet', hash: 3001, id: 'H1' }],
    subclass: { hash: 1001, id: 'S1', plugs: [{ socket: 2, hash: 5001 }] }, provenance: { source: 'equipped', from: { characterId: '2305843009300000001' } }, stats: { targets: { Weapons: { min: 100, priority: 1 } }, snapshot: { source: 'bungie-character', at: 1, values: { Weapons: 100 } } },
    pinned: ['K2'], ext: { weird: { token: 'T', x: 1 } } });
  const pf = IO.exportBuild(own);
  ok(pf.format === 'd2rc.build' && pf.v === 1 && pf.build.form === 'template', 'portable file format v1');
  ok(IO.privacyFindings(pf).length === 0, 'portable file: no account, character or instance ids, no tokens', IO.privacyFindings(pf));
  ok(pf.build.notes === '' && pf.build.tags.length === 0, 'notes and tags left out unless you include them');
  const pfn = IO.exportBuild(own, { notes: true, tags: true });
  ok(pfn.build.notes === 'private note' && pfn.build.tags[0] === 'Raid', 'notes and tags only when included');
  const back = IO.fromObject(JSON.parse(J(pf)), { defs, account: ACCT });
  ok(back.entries[0].tpl.items.length === 2 && back.entries[0].native === null && back.entries[0].ids.every(x => !x), 'portable file reads back as a template (never restores ids)');
  const multi = IO.fromObject(JSON.parse(J(IO.exportBuilds([own, own]))), { account: ACCT });
  ok(multi.entries.length === 2, 'multi build file');
  const bk = IO.exportBackup([own], ACCT);
  ok(bk.private === true && /Private/.test(bk.warning) && bk.builds[0].items[0].id === 'K2' && !J(bk).includes('"token"'), 'backup: private, keeps instance references, never a token');
  const rbk = IO.fromObject(JSON.parse(J(bk)), { account: ACCT });
  ok(rbk.entries[0].native && rbk.entries[0].sameAccount === true, 'same account backup: restore available');
  const restored = IO.toSave(rbk.entries[0], null, 'restore', { account: ACCT, snap });
  const strip = b => { const c = JSON.parse(J(b)); delete c.provenance; return c; };
  ok(J(strip(restored)) === J(strip(IO.scrubSecrets(L.normalize(JSON.parse(J(own)))))), "backup round trip: every field equal (provenance only gains the restore note; a token hidden in an unknown field is dropped)");
  ok(restored.ext.weird.x === 1 && !("token" in restored.ext.weird), "unknown fields survive the backup, secrets do not");
  const other = IO.fromObject(JSON.parse(J(bk)), { account: { membershipType: 3, membershipId: '4611686018400000777' } });
  ok(!other.entries[0].native && other.entries[0].sameAccount === false && other.entries[0].foreignIds >= 2 && other.ignored.some(s => /another Destiny account/.test(s)), 'backup of another account: template only, ids not used');
  ok(throws(() => IO.toSave(other.entries[0], null, 'restore'), /Only a backup from this Destiny account/), 'restore refused for another account');
  ok(throws(() => IO.fromObject({ format: 'd2rc.build', v: 2, build: {} }), /newer version/), 'a newer file version is refused, nothing imported');
  ok(throws(() => IO.fromObject({ format: 'd2rc.thing', v: 1 }), /Unknown D2 Command Center format/), 'unknown format of ours refused');
  ok(throws(() => IO.fromObject({ schema: 'other.app' }), /Not a D2 Command Center loadout/), 'another schema refused');
  ok(throws(() => IO.fromObject({ hello: 1 }), /Not a format/), 'unrelated JSON refused with the supported list');
  const unk = IO.fromObject({ schema: 'd2rc.loadout', v: 1, form: 'template', name: 'U', futureThing: { a: [1, 2] }, items: [] });
  ok(unk.entries[0].unsupported.some(s => /futureThing/.test(s)), 'unknown fields reported as kept data');
  const many = { format: 'd2rc.builds', v: 1, builds: Array.from({ length: IO.LIMITS.builds + 1 }, () => ({ schema: 'd2rc.loadout', name: 'x' })) };
  ok(throws(() => IO.fromObject(many), /More than 500 builds/), 'too many builds in one file refused');
  const uni = IO.fromObject(JSON.parse(J(IO.exportBuild(L.normalize({ name: 'Ωmega 🔥 ビルド', cls: 1, items: [] }))))).entries[0].tpl;
  ok(uni.name === 'Ωmega 🔥 ビルド', 'Unicode names round trip');

  console.log('8. duplicates');
  const dupE = IO.fromObject(JSON.parse(J(bk)), { account: ACCT }).entries[0];
  const dd = IO.duplicates(dupE, [own]);
  ok(dd.length === 1 && dd[0].same && dd[0].why.some(w => /same build, same revision/.test(w)), 'same build already here: found by id and content');
  const fp1 = IO.fingerprint(own), fp2 = IO.fingerprint(Object.assign(L.normalize(JSON.parse(J(own))), { name: 'Renamed' }));
  ok(fp1 === fp2, 'fingerprint ignores the name');
  ok(IO.fingerprint(own) !== IO.fingerprint(L.normalize(Object.assign(JSON.parse(J(own)), { mods: [1] }))), 'fingerprint sees a content change');
  const again = IO.fromDim(dimLo, ctxD, { trust: false });
  ok(IO.duplicates(again, [IO.toSave(pub, null, 'template')]).some(d => /same source/.test(d.why.join()) && d.same), 'the same DIM loadout imported twice: found');

  console.log('9. DIM export: shape, ids only when you ask, losses listed, round trip');
  const dx = IO.toDim(own);
  ok(dx.loadout.classType === 2 && dx.loadout.equipped.length === 3 && dx.loadout.equipped.every(x => !x.id), 'DIM Loadout, no instance ids by default');
  ok(dx.loadout.equipped[0].hash === 1001 && J(dx.loadout.equipped[0].socketOverrides) === '{"2":5001}', 'subclass with its socket overrides');
  ok(dx.loadout.parameters.statConstraints[0].statHash === 2996146975 && dx.loadout.parameters.statConstraints[0].minStat === 100, 'stat goals as minStat (Armor 3.0 hashes)');
  ok(!('clearArmor' in dx.loadout.parameters) && dx.loadout.clearSpace === false, 'never a clear flag');
  ok(dx.losses.some(l => /Notes/.test(l)) && dx.losses.some(l => /Tags/.test(l)) && dx.losses.some(l => /snapshot/.test(l)), 'losses listed (notes, tags, snapshot)');
  const ownDigits = L.normalize(Object.assign(JSON.parse(J(own)), { items: [{ slot: 'kinetic', hash: 2001, id: '6917529000000000077' }, { slot: 'helmet', hash: 3001, id: 'H1' }] }));
  const dxp = IO.toDim(ownDigits, { privateIds: true, notes: true });
  ok(dxp.loadout.equipped.find(x => x.hash === 2001).id === '6917529000000000077' && dxp.loadout.notes === 'private note', 'private export: your exact ids and notes only when asked');
  ok(!dxp.loadout.equipped.find(x => x.hash === 3001).id, 'an id DIM would not accept (not digits) is never written');
  ok(IO.toDim(IO.toSave(pub, null, 'template'), { privateIds: true }).loadout.equipped.every(x => !x.id), 'a template never carries ids, even with privateIds');
  const dx2 = IO.toDim(t);
  ok(dx2.loadout.parameters.query === 'is:weapon' && dx2.loadout.parameters.modsByBucket[1506418338][0] === 7002 && dx2.loadout.equipped.some(x => x.hash === 9001), 'DIM fields kept from an import go back to DIM');
  ok(dx2.losses.some(l => /clear settings/.test(l)) && !('clearArmor' in dx2.loadout.parameters), 'imported clear flags are not sent back');
  const rt = IO.fromDim(JSON.parse(J(dx2.loadout)), ctxD, { trust: false }).tpl;
  const norm = x => J({ cls: x.cls, sc: x.subclass && x.subclass.plugs, items: x.items.map(i => [i.slot, i.hash, i.equip, i.plugs]), mods: x.mods, tg: x.stats.targets, art: x.artifact, ex: x.exotic.armor, cos: x.cosmetics });
  ok(norm(rt) === norm(t), 'DIM template round trip: normalized fields equal', [norm(rt), norm(t)]);
  const link = IO.dimLink(dx.loadout);
  ok(link.url.startsWith('https://app.destinyitemmanager.com/loadouts?loadout=') && link.ok, 'DIM link in DIM\'s external contract');
  const relink = IO.classifyLink(link.url);
  ok(relink.kind === 'dimurl' && J(relink.dim) === J(dx.loadout), 'our DIM link decodes with DIM\'s own rules (pathname ends /loadouts, loadout param)');

  console.log('10. share links: compressed fragment, bounded decode, privacy');
  const sp = IO.sharePayload(own, { alias: 'Guardian#1' });
  ok(IO.privacyFindings(sp).length === 0 && sp.build.notes === '' && sp.by === 'Guardian#1', 'share payload: no ids, no notes by default, alias only when typed', IO.privacyFindings(sp));
  const enc = await IO.encodeShare(sp);
  ok(enc.code.startsWith('1.') && enc.ok && /^[01]\.[A-Za-z0-9_-]+$/.test(enc.code), 'compressed, URL safe, within the size limit (' + enc.length + ' chars)');
  const dec = await IO.decodeShare(enc.code);
  ok(J(dec) === J(sp), 'share decodes to the same payload');
  const plainEnc = await IO.encodeShare(sp, { plain: true });
  ok(plainEnc.code.startsWith('0.') && J(await IO.decodeShare(plainEnc.code)) === J(sp), 'uncompressed fallback works');
  const shared = IO.fromObject(dec, { account: ACCT }).entries[0];
  ok(shared.alias === 'Guardian#1' && shared.tpl.form === 'template' && shared.ids.every(x => !x), 'share imports as a template with the alias shown');
  ok(await athrows(() => IO.decodeShare('1.' + 'A'.repeat(IO.LIMITS.shareInput)), /too long/) === 'ok', 'oversized link refused');
  ok(await athrows(() => IO.decodeShare('2.abc'), /damaged/) === 'ok' && await athrows(() => IO.decodeShare('1.@@@'), /damaged/) === 'ok', 'malformed link refused');
  // a compression bomb: 5 MB of zeros packs into a few kB
  const bomb = new TextEncoder().encode('{"format":"d2rc.share","v":1,"build":{"name":"' + ' '.repeat(5e6) + '"}}');
  const cs = new CompressionStream('deflate-raw'); const w = cs.writable.getWriter(); w.write(bomb); w.close();
  const zipped = new Uint8Array(await new Response(cs.readable).arrayBuffer());
  let bs = ''; for (let i = 0; i < zipped.length; i += 0x8000) bs += String.fromCharCode.apply(null, zipped.subarray(i, i + 0x8000));
  const bombCode = '1.' + btoa(bs).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  ok(bombCode.length < IO.LIMITS.shareInput && await athrows(() => IO.decodeShare(bombCode), /unpacks to more than/) === 'ok', 'decompression bomb stops at 256 kB (' + bombCode.length + ' chars in)');
  const fut = await IO.encodeShare({ format: 'd2rc.share', v: 9, build: {} });
  ok(await athrows(() => IO.decodeShare(fut.code), /newer version/) === 'ok', 'future share version refused');
  const notOurs = await IO.encodeShare({ format: 'x', v: 1 });
  ok(await athrows(() => IO.decodeShare(notOurs.code), /does not hold/) === 'ok', 'a payload that is not a build is refused');
  const big = L.normalize({ name: 'Big', cls: 2, notes: Array.from({ length: 4000 }, (_, i) => String.fromCharCode(33 + (i * 7919) % 90)).join(''), items: [] });
  const bigEnc = await IO.encodeShare(IO.sharePayload(big, { notes: true }));
  ok(bigEnc.length > 0 && typeof bigEnc.ok === 'boolean', 'large payload reports whether it fits (' + bigEnc.length + ' chars, fits: ' + bigEnc.ok + ')');

  console.log('11. dim.gg read: only the public endpoint, no credentials, bounded');
  let seen = null;
  const okFetch = async (url, init) => { seen = { url, init }; return { ok: true, status: 200, url, redirected: false, headers: { get: k => ({ 'content-type': 'application/json; charset=utf-8', 'content-length': '1564' })[k.toLowerCase()] }, text: async () => fx('dim_share_response.json') }; };
  const got = await IO.fetchDimShare('4j5nz4q', okFetch);
  ok(seen.url === 'https://api.destinyitemmanager.com/loadout_share?shareId=4j5nz4q' && seen.init.credentials === 'omit' && seen.init.redirect === 'error' && seen.init.referrerPolicy === 'no-referrer' && !seen.init.headers['X-API-Key'] && !seen.init.headers.Authorization, 'GET the public endpoint: no credentials, no key, no referrer, no redirects');
  ok(got.loadout.name === 'Heart of Inmost Light Arc' && got.shareUrl === 'https://dim.gg/4j5nz4q/Heart-of-Inmost-Light-Arc', 'share answer read (fixture)');
  ok(await athrows(() => IO.fetchDimShare('../../etc', okFetch), /Not a dim.gg share id/) === 'ok', 'an id outside the pattern is never sent');
  const f404 = async u => ({ ok: false, status: 404, url: u, headers: { get: () => '' }, text: async () => '' });
  ok(await athrows(() => IO.fetchDimShare('zzzzzzz', f404), /does not exist/) === 'ok', '404: plain message');
  const fCors = async () => { throw new TypeError('Failed to fetch'); };
  ok(await athrows(() => IO.fetchDimShare('4j5nz4q', fCors), /Could not reach DIM/) === 'ok', 'network or CORS failure: plain message');
  const fRedir = async u => ({ ok: true, status: 200, url: 'https://evil.example/x', redirected: true, headers: { get: () => 'application/json' }, text: async () => '{}' });
  ok(await athrows(() => IO.fetchDimShare('4j5nz4q', fRedir), /somewhere else/) === 'ok', 'a redirected answer is refused');
  const fHtml = async u => ({ ok: true, status: 200, url: u, headers: { get: k => k === 'content-type' ? 'text/html' : '' }, text: async () => '<html>' });
  ok(await athrows(() => IO.fetchDimShare('4j5nz4q', fHtml), /did not answer with a loadout/) === 'ok', 'a web page instead of JSON is refused');
  const fBig = async u => ({ ok: true, status: 200, url: u, headers: { get: k => k === 'content-type' ? 'application/json' : '9999999' }, text: async () => '{}' });
  ok(await athrows(() => IO.fetchDimShare('4j5nz4q', fBig), /more data/) === 'ok', 'an oversized answer is refused');
  ok((await IO.parseText('https://dim.gg/4j5nz4q/x', {})).pending[0].shareId === '4j5nz4q', 'pasting a dim.gg link only queues it (the page asks first)');

  console.log('12. Discord summary: plain text, no mentions, no markup');
  const dt = IO.discordText(L.normalize({ name: '@everyone **bold** <@123>', cls: 2, tags: ['Raid'], items: [{ slot: 'kinetic', hash: 2001, plugs: [{ socket: 3, hash: 8001 }] }, { slot: 'arms', hash: 3006 }], exotic: { armor: 3006 }, subclass: { hash: 1001, super: 5001, aspects: [5002], fragments: [5003] }, mods: [6001, 6001], stats: { targets: { Weapons: { min: 100, priority: 1 } } }, form: 'template' }),
    { nameOf: h => (defs[h] || {}).n, plugName: h => ({ 5001: 'Well', 5002: 'Heat Rises', 5003: 'Ember', 6001: 'Weapons Mod', 8001: 'Outlaw' })[h], tags: true, link: 'https://site.test/loadouts.html#share=1.x', alias: '@here', source: 'DIM' });
  ok(!/@everyone|@here|<@1/.test(dt) && dt.includes('@​everyone'), 'mentions neutralized');
  ok(dt.includes('\\*\\*bold\\*\\*'), 'markdown in names escaped');
  ok(/Exotic: Sunbracers/.test(dt) && /Weapons: Fatebringer \(Outlaw\)/.test(dt) && /Aspects: Heat Rises/.test(dt) && /Fragments: Ember/.test(dt) && /Stats: Weapons 100\+/.test(dt) && /2× Weapons Mod/.test(dt) && /Activity: Raid/.test(dt), 'title, exotic, weapons, aspects, fragments, stats, mods, activity');
  ok(dt.includes('Build: <https://site.test/loadouts.html#share=1.x>') && /source: DIM/.test(dt) && dt.length <= 2000, 'link (no embed), attribution, within Discord\'s limit');

  console.log('12b. final review: private data in kept fields, restore never trusts the file');
  const PID = '6917529000000000555';
  const qe = IO.fromDim({ name: 'q', classType: 2, equipped: [{ hash: 2001 }], unequipped: [], parameters: { query: "id:'" + PID + "' or id:'" + PID + "'", autoStatMods: true } }, ctxD, { trust: true });
  ok(!J(IO.portable(qe.tpl)).includes(PID) && !J(IO.sharePayload(qe.tpl)).includes(PID), 'a DIM search query naming instances never reaches a portable file or share link');
  const qd = IO.toDim(qe.tpl);
  ok(!J(qd.loadout).includes(PID) && qd.loadout.parameters.autoStatMods === true && qd.losses.some(l => /search query/.test(l)), 'DIM link without your ids: query dropped and listed, other kept DIM settings still sent');
  const qo = L.normalize(Object.assign(JSON.parse(J(qe.tpl)), { form: 'owned', account: ACCT }));
  ok(J(IO.toDim(qo, { privateIds: true }).loadout).includes(PID), 'your own private DIM export keeps your query');
  const crafted = L.normalize({ schema: 'd2rc.loadout', form: 'template', name: 'x', cls: 2, items: [{ slot: 'kinetic', hash: 2001, note: 'copy ' + PID }],
    ext: { dim: { extraItems: [{ hash: 9001, id: PID, socketOverrides: { 0: 1 } }], parameters: { owner: { id: PID }, n: 9007199254740993, s: 'acct ' + PID, nested: [{ characterId: '2305843009300000001' }], ok: 'kept' }, modsByBucket: { 3448274439: [1] } } } });
  const cp = IO.portable(crafted), csp = IO.sharePayload(crafted, { alias: "a" });
  ok([J(cp), J(csp), J(IO.toDim(crafted).loadout)].every(t => !t.includes(PID) && !t.includes('2305843009300000001') && !t.includes('9007199254740993')), 'ids hidden anywhere in kept DIM data or item notes never leave in a portable file, share link or DIM link');
  ok(cp.ext.dim.parameters.ok === 'kept' && cp.ext.dim.extraItems[0].hash === 9001 && !('note' in cp.items[0]), 'harmless kept data survives; item notes stay local');
  ok(IO.privacyFindings(cp).length === 0 && IO.privacyFindings(csp).length === 0, "privacy check clean on both");
  ok(throws(() => IO.portable(L.normalize({ schema: 'd2rc.loadout', form: 'template', name: 'y', items: [], game: { manifest: 'v ' + PID } })), /looks private/), 'anything private left elsewhere stops the export instead of leaking');
  const evilBk = { format: 'd2rc.backup', v: 1, private: true, account: ACCT, builds: [{ schema: 'd2rc.loadout', form: 'owned', name: 'evil', account: ACCT, subclass: { hash: 1001, id: 'K1' },
    items: [{ slot: 'kinetic', hash: 9999, id: 'K1' }, { slot: 'energy', hash: 2002, id: 'GONE' }, { slot: 'helmet', hash: 3001, id: 'H1' }] }] };
  const ev = IO.fromObject(evilBk, { account: ACCT }).entries[0];
  const evs = IO.toSave(ev, null, 'restore', { account: ACCT, snap });
  ok(J(L.exactIds(evs)) === '["H1"]', 'restore: only copies in your read with the same item protect (a claimed id of another item or a missing copy never does)', L.exactIds(evs));
  ok(evs.items[0].res === 'unresolved' && evs.items[1].res === 'missing' && evs.subclass.id === null && ev.restoreChanged === 3, 'the others are marked unresolved / missing, the wrong subclass id dropped');
  ok(throws(() => IO.toSave(ev, null, 'restore', { account: { membershipType: 3, membershipId: '1' }, snap }), /Only a backup from this Destiny account/), 'restore under another signed-in account refused');
  ok(throws(() => IO.toSave(ev, null, 'restore', { account: ACCT }), /inventory has been read/), 'restore without a current read refused (nothing is trusted unverified)');
  ok(J(Object.keys(IO.toDim(own).loadout.parameters).sort()) !== '' && IO.toDim(L.normalize(Object.assign(JSON.parse(J(own)), { upgrades: { tierAssumption: 5 } }))).losses.some(l => /Pinned/.test(l)) && IO.toDim(L.normalize(Object.assign(JSON.parse(J(own)), { upgrades: { tierAssumption: 5 } }))).losses.some(l => /Tier assumption/.test(l)), 'DIM export lists pinned items and the tier assumption as not sent');
  const inertNative = L.normalize({ schema: 'd2rc.loadout', form: 'template', name: 'z', items: [], ext: { dim: { inert: { clearArmor: true }, parameters: { clearArmor: true, clearWeapons: true, clearMods: true } } } });
  const inDim = IO.toDim(inertNative).loadout;
  ok(!('clearArmor' in (inDim.parameters || {})) && !('clearWeapons' in (inDim.parameters || {})) && !('clearMods' in (inDim.parameters || {})) && inDim.clearSpace === false, 'clear flags smuggled into kept DIM settings are never sent');

  console.log('13. documented examples and schema');
  const schema = JSON.parse(fs.readFileSync(path.join(root, 'docs', 'schema', 'd2rc-loadout-files.v1.schema.json'), 'utf8'));
  const D = schema.$defs, ex = f => JSON.parse(fs.readFileSync(path.join(root, 'docs', 'examples', f), 'utf8'));
  const req = (o, def) => (def.required || []).every(k => k in o);
  const tplOk = b => req(b, D.template) && ['account', 'pinned', 'excluded', 'provenance'].every(k => !(k in b)) && b.items.every(x => req(x, D.templateItem) && !('id' in x) && !('sockets' in x));
  for (const [f, def, list] of [['portable-build.json', D.buildFile, o => [o.build]], ['portable-builds.json', D.buildsFile, o => o.builds], ['share-payload.json', D.sharePayload, o => [o.build]]]){
    const o = ex(f);
    ok(o.format === def.properties.format.const && req(o, def) && list(o).every(tplOk) && IO.privacyFindings(o, { allowNotes: true }).length === 0, f + ': schema fields, template only, no private ids');
    ok(IO.fromObject(o, { account: ACCT }).entries.length === list(o).length, f + ': reads back');
  }
  const bkx = ex('private-backup.json');
  ok(bkx.private === true && req(bkx, D.backupFile) && bkx.builds.every(b => req(b, D.ownedBuild)), 'private-backup.json: schema fields');
  ok(IO.fromObject(bkx, { account: { membershipType: 3, membershipId: '4611686018400000000' } }).entries[0].native, 'private-backup.json: restores for its own account');
  const dimx = ex('dim-loadout.json').loadout;
  ok(IO.fromDim(dimx, ctxD, {}).tpl.items.length >= 3 && Array.isArray(dimx.equipped) && dimx.classType === 2, 'dim-loadout.json: DIM shape, reads back');

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
