// Synthetic, made up files for the import center tests, shaped like DIM's exports (dim-api 8510ede5d9dc ExportResponse,
// DIM b14bb3ef6a06 spreadsheets.ts). No real account, item or backup data.
const ME = '4611686018400000042', LINKED = '4611686018400000077', OTHER = '4611686018400000099';
const id = n => String(6917529000000000000n + BigInt(n));
const SUB = 3284755031, K = 1498876634, E = 2465295065, P = 953998645, HELM = 3448274439, ARMS = 3551918588, CHEST = 14239492, LEGS = 20886954, CLS = 1585787867, GHOST = 4023194814;
const defs = {
  1001: { n: 'Dawnblade', b: SUB, tier: 5, c: 2, it: 16 }, 2001: { n: 'Fatebringer', b: K, tier: 5, c: 3, it: 3 }, 2002: { n: 'Riptide', b: E, tier: 5, c: 3, it: 3 }, 2003: { n: 'Gjallarhorn', b: P, tier: 6, c: 3, it: 3 },
  3001: { n: 'Warlock Helm', b: HELM, tier: 5, c: 2, it: 2 }, 3002: { n: 'Titan Gauntlets', b: ARMS, tier: 5, c: 0, it: 2 }, 3003: { n: 'Hunter Vest', b: CHEST, tier: 5, c: 1, it: 2 }, 4001: { n: 'Ghost Shell', b: GHOST, tier: 5, c: 3, it: 24 } };
const item = (n, hash, o) => Object.assign({ id: id(n), hash, name: defs[hash].n, it: defs[hash].it, bucket: defs[hash].b, loc: 'Vault', charId: null, equipped: false, postmaster: false, power: 2000, tier: 3, rar: defs[hash].tier, cls: defs[hash].c }, o || {});
function snapshot(){
  const items = [item(1, 2001, { loc: 'Warlock (equipped)', charId: 'c1', equipped: true, power: 2010 }), item(2, 2001), item(3, 2002), item(4, 3001), item(5, 3002), item(6, 3003), item(7, 4001), item(8, 2003)];
  return { items: Object.fromEntries(items.map(i => [i.id, i])), sockets: { [id(1)]: [8001, 8002], [id(2)]: [8003], [id(4)]: [6001] }, game: {}, chars: [{ id: 'c1', name: 'Warlock', cls: 2 }] };
}
const plugNames = { 8001: 'Rapid Hit', 8002: 'Kill Clip', 8003: 'Outlaw', 6001: 'Grenade Mod' };
const loadout = (name, ids, o) => Object.assign({ id: 'dim-' + name.replace(/\W+/g, '-'), name, classType: 2, createdAt: 1700000000000, lastUpdatedAt: 1710000000000, notes: 'Notes for ' + name,
  equipped: ids.map(([n, hash]) => ({ id: id(n), hash })), unequipped: [], parameters: { mods: [6001, 6001], statConstraints: [{ statHash: 2996146975, minStat: 100 }] } }, o || {});
function dimBackup(){
  return {
    settings: { itemSize: 50, charCol: 3, autoLockTagged: true, organizerColumnsWeapons: ['icon', 'name'], dimApiKey: 'SHOULD-NEVER-BE-KEPT', apiPermissionGranted: true, homeUrl: 'https://example.invalid/x',
      loStatConstraintsByClass: { 2: [{ statHash: 1735777505, minStat: 120, maxStat: 160 }, { statHash: 2996146975, minStat: 90 }, { statHash: 111 }], 0: [{ statHash: 392767087, minTier: 8 }] }, loParameters: { assumeArmorMasterwork: 3, autoStatMods: false } },
    loadouts: [
      { platformMembershipId: ME, destinyVersion: 2, loadout: loadout('Dawn', [[1, 2001], [4, 3001]]) },
      { platformMembershipId: ME, destinyVersion: 2, loadout: loadout('Gone gear', [[900, 2002]]) },
      { platformMembershipId: OTHER, destinyVersion: 2, loadout: loadout('Their build', [[2, 2001]]) },
      { platformMembershipId: ME, destinyVersion: 1, loadout: loadout('Old game', []) },
      { platformMembershipId: ME, destinyVersion: 2, loadout: 'broken' }],
    tags: [
      { platformMembershipId: ME, destinyVersion: 2, annotation: { id: id(1), tag: 'favorite', notes: 'keep forever', craftedDate: 1690000000 } },
      { platformMembershipId: ME, destinyVersion: 2, annotation: { id: id(2), tag: 'junk', notes: '=HYPERLINK("http://example.invalid","x")' } },
      { platformMembershipId: ME, destinyVersion: 2, annotation: { id: id(3), tag: 'keep' } },
      { platformMembershipId: ME, destinyVersion: 2, annotation: { id: id(4), tag: 'infuse', notes: '<img src=x onerror=alert(1)>' } },
      { platformMembershipId: ME, destinyVersion: 2, annotation: { id: id(900), tag: 'keep', notes: 'dismantled since' } },
      { platformMembershipId: ME, destinyVersion: 2, annotation: { id: '0', tag: 'junk' } },
      { platformMembershipId: ME, destinyVersion: 2, annotation: { id: id(5), tag: 'sunset' } },
      { platformMembershipId: OTHER, destinyVersion: 2, annotation: { id: id(6), tag: 'junk', notes: 'someone else' } },
      { platformMembershipId: ME, destinyVersion: 1, annotation: { id: id(7), tag: 'keep' } },
      { nonsense: true }],
    itemHashTags: [{ hash: 2001, tag: 'favorite' }, { platformMembershipId: ME, itemHashTag: { hash: 2002, notes: 'all copies' } }],
    triumphs: [{ platformMembershipId: ME, triumphs: [11, 12] }, { platformMembershipId: OTHER, triumphs: [99] }],
    searches: [
      { destinyVersion: 2, platformMembershipId: ME, search: { query: 'is:weapon tag:keep', saved: true, usageCount: 3, lastUsage: 1720000000000, type: 1 } },
      { destinyVersion: 2, platformMembershipId: ME, search: { query: 'fatebringer', saved: true, usageCount: 1, lastUsage: 1720000000001, type: 1 } },
      { destinyVersion: 2, platformMembershipId: ME, search: { query: 'only history', saved: false, usageCount: 9, lastUsage: 1720000000002, type: 1 } },
      { destinyVersion: 2, platformMembershipId: OTHER, search: { query: 'their search', saved: true, type: 1 } },
      { destinyVersion: 1, search: { query: 'd1', saved: true, type: 1 } }],
    watermark: 12345, somethingNew: { a: 1 } };
}
const quote = v => /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
const csv = rows => rows.map(r => r.map(c => quote(String(c))).join(',')).join('\r\n') + '\r\n';
function weaponCsv(extra){
  return '﻿' + csv([['Name', 'Hash', 'Id', 'Tag', 'Rarity', 'Tier', 'Type', 'Category', 'Element', 'Power', 'Owner', 'Locked', 'Equipped', 'Notes', 'Perks 0', 'Perks 1', 'Perks 2'],
    ['Fatebringer', 2001, '"' + id(1) + '"', 'favorite', 'Legendary', 3, 'Hand Cannon', 'KineticSlot', 'Kinetic', 2010, 'Warlock(2000)', 'true', 'true', 'keep forever', 'Rapid Hit*', 'Outlaw', 'Kill Clip*'],
    ['Fatebringer', 2001, '"' + id(2) + '"', 'keep', 'Legendary', 3, 'Hand Cannon', 'KineticSlot', 'Kinetic', 1990, 'Titan(2000)', 'false', 'false', 'line one\nline two, with "quotes"', 'Rampage*'],
    ['Riptide', 9999, '"' + id(3) + '"', 'junk', 'Legendary', 3, 'Fusion', 'Energy', 'Stasis', 2000, 'Vault', 'false', 'false', ''],
    ['Missing One', 2002, '"' + id(555) + '"', '', 'Legendary', 3, 'Fusion', 'Energy', 'Stasis', 2000, 'Vault', 'false', 'false', 'gone'],
    ['No id', 2002, '0', 'keep', 'Legendary', 3, 'Fusion', 'Energy', 'Stasis', 2000, 'Vault', 'false', 'false', '']].concat(extra || []));
}
function armorCsv(){
  return csv([['Name', 'Hash', 'Id', 'Tag', 'Rarity', 'Tier', 'Type', 'Source', 'Equippable', 'Power', 'Energy Capacity', 'Weapons', 'Health', 'Total', 'Owner', 'Locked', 'Equipped', 'Notes', 'Perks 0'],
    ['Warlock Helm', 3001, '"' + id(4) + '"', 'infuse', 'Legendary', 3, 'Helmet', '', 'Warlock', 2000, 10, 20, 10, 60, 'Vault', 'false', 'false', '', 'Grenade Mod*'],
    ['Warlock Helm', 3001, '"' + id(4) + '"', 'infuse', 'Legendary', 3, 'Helmet', '', 'Warlock', 2000, 10, 20, 10, 60, 'Vault', 'false', 'false', '', 'Grenade Mod*']]);
}
const ghostCsv = () => csv([['Name', 'Hash', 'Id', 'Tag', 'Rarity', 'Tier', 'Source', 'Energy Capacity', 'Owner', 'Locked', 'Equipped', 'Notes', 'Perks 0'], ['Ghost Shell', 4001, '"' + id(7) + '"', 'archive', 'Legendary', '', '', 10, 'Vault', 'false', 'false', 'old friend']]);
// an account bigger than usual: 1,600 items, 60 builds, thousands of tags and searches
function large(){
  const snap = { items: {}, sockets: {}, game: {}, chars: [] };
  for (let n = 0; n < 1600; n++){ const hash = [2001, 2002, 3001, 3002, 3003][n % 5], x = item(10000 + n, hash); snap.items[x.id] = x; snap.sockets[x.id] = [8001, 8002, 8003]; }
  const ids = Object.values(snap.items);
  const dim = { settings: {}, itemHashTags: [], triumphs: [], loadouts: Array.from({ length: 60 }, (_, k) => ({ platformMembershipId: ME, destinyVersion: 2, loadout: loadout('Large ' + k, ids.slice(k * 5, k * 5 + 5).map(i => [Number(BigInt(i.id) - 6917529000000000000n), i.hash])) })),
    tags: Array.from({ length: 5000 }, (_, k) => ({ platformMembershipId: ME, destinyVersion: 2, annotation: { id: k < 1600 ? ids[k].id : id(50000 + k), tag: ['keep', 'junk', 'favorite'][k % 3], notes: 'note ' + k } })),
    searches: Array.from({ length: 3000 }, (_, k) => ({ destinyVersion: 2, platformMembershipId: ME, search: { query: 'is:weapon name:"gun ' + k + '"', saved: k % 2 === 0, usageCount: 1, lastUsage: 1720000000000 + k, type: 1 } })) };
  const rows = ids.filter(i => i.it === 3).map(i => [i.name, i.hash, '"' + i.id + '"', 'keep', 'Legendary', 3, 'Hand Cannon', 'KineticSlot', 'Kinetic', 2000, 'Vault', 'false', 'false', 'note', 'Rapid Hit*', 'Outlaw', 'Kill Clip*']);
  return { snap, dim, csv: csv([['Name', 'Hash', 'Id', 'Tag', 'Rarity', 'Tier', 'Type', 'Category', 'Element', 'Power', 'Owner', 'Locked', 'Equipped', 'Notes', 'Perks 0', 'Perks 1', 'Perks 2']].concat(rows)) };
}
module.exports = { ME, LINKED, OTHER, id, defs, snapshot, plugNames, loadout, dimBackup, csv, weaponCsv, armorCsv, ghostCsv, large };
