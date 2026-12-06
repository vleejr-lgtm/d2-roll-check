// 05L artifact remediation: checks Studio's artifact data model against the REAL Bungie manifest tables. Needs the tables
// downloaded by hand into a folder (never committed: Bungie definitions are not republished here): set D2RC_MANIFEST_DIR to a
// folder holding DestinyInventoryItemDefinition.json (items.json), DestinySeasonDefinition.json, DestinyPlugSetDefinition.json
// and DestinyArtifactDefinition.json. Without it the test says so and passes (CI has no such folder).
const fs = require('fs'), path = require('path');
const dir = process.env.D2RC_MANIFEST_DIR;
if (!dir || !fs.existsSync(path.join(dir, 'items.json'))){ console.log('skipped: D2RC_MANIFEST_DIR not set (real manifest tables are not in the repository)'); console.log('errors []'); process.exit(0); }
const S = require('../studio.js'), rd = f => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
const I = rd('items.json'), SE = rd('DestinySeasonDefinition.json'), PS = rd('DestinyPlugSetDefinition.json');
let bad = 0; const ok = (c, m, x) => { console.log((c ? 'ok   ' : 'FAIL ') + m + (c || x === undefined ? '' : ' ' + JSON.stringify(x))); if (!c) bad++; };
const art = Object.values(I).filter(d => d.inventory && d.inventory.bucketTypeHash === 1506418338);
const items = art.map(d => ({ hash: d.hash, name: (d.displayProperties || {}).name || '', seasonHash: d.seasonHash || 0, sockets: !!(d.sockets && d.sockets.socketEntries && d.sockets.socketEntries.length), index: d.index }));
const seasons = Object.values(SE).map(s => ({ hash: s.hash, number: s.seasonNumber, start: s.startDate, end: s.endDate, name: (s.displayProperties || {}).name, artifactItemHash: s.artifactItemHash }));
const shared = [...new Set(art.map(d => d.preview && d.preview.artifactHash).filter(Boolean))];
const R = S.artifactFamilies({ items, seasons, shared, now: process.env.D2RC_NOW || Date.now() });
const names = R.families.map(f => f.name);
ok(new Set(names).size === names.length, 'one entry per artifact name (' + names.length + ' families from ' + art.length + ' items, ' + art.filter(d => !(d.displayProperties || {}).name).length + ' nameless placeholders dropped)');
const nums = R.families.filter(f => f.season).map(f => f.season.number);
ok(nums.every((n, i) => !i || nums[i - 1] >= n), 'newest first by season number', nums);
ok(R.current && R.current.name === 'Encrypted Data Disk' && R.current.season.number === 28 && R.current.currentHow === 'season', 'current artifact by season dates: ' + (R.current && R.current.name));
ok(R.families[0].current, 'the current artifact is first');
for (const nm of ["Hunter's Journal", 'Encrypted Data Disk', 'Implement of Curiosity']){
  const f = R.families.find(x => x.name === nm); ok(!!f && f.source === 'socketed' && f.hashes.length >= 3, nm + ': ' + (f && f.hashes.length) + ' item records, one entry, perk source ' + (f && f.perkHash));
  const model = S.socketModel(I[f.perkHash], PS, I, null);
  const per = model.tiers.map(t => t.perks.length), all = model.tiers.flatMap(t => t.perks.map(p => p.hash));
  ok(per.join('/') === '7/7/7' && new Set(all).size === 21, nm + ': three tiers of 7 distinct perks, none repeated (' + per.join('/') + ')');
  ok(model.max === 7 && model.tiers.map(t => t.slots).join('/') === '2/3/2' && model.cumulative, nm + ': 2/3/2 perk sockets, max 7, cumulative plug sets');
  const t1 = model.tiers[0].perks.map(p => p.hash), t3 = model.tiers[2].perks.map(p => p.hash);
  ok(S.checkArtifact({ hash: f.pick, unlocked: t1.slice(0, 7) }, model).ok, nm + ': all 7 tier 1 perks fit the 7 sockets (a tier 1 perk can sit in any tier)');
  ok(!S.checkArtifact({ hash: f.pick, unlocked: t3.slice(0, 3) }, model).ok, nm + ': 3 tier 3 perks do not fit the 2 tier 3 sockets');
  ok(!S.checkArtifact({ hash: f.pick, unlocked: all.slice(0, 8) }, model).ok, nm + ': 8 perks exceed the 7 sockets');
  const txt = [model.about].concat(all.map(h => I[h].displayProperties.description)).join(' ');
  ok(!/[\uE000-\uF8FF]/.test(S.cleanText(txt)) && !/\[[A-Za-z' ]+\]/.test(S.cleanText(txt)), nm + ': description has no bracket tokens or private use glyphs after cleaning', S.cleanText(model.about));
}
const none = R.families.filter(f => f.source === 'none'); ok(none.length > 0 && none.every(f => f.season), none.length + ' earlier artifacts have no perk data in the manifest: listed, not plannable, e.g. ' + none.slice(0, 2).map(f => f.name).join(', '));
const scep = R.families.find(f => f.name === 'Ascendant Scepter'); ok(scep && scep.season.number === 20, 'Ascendant Scepter (one record carries the wrong season hash) is season 20', scep && scep.season);
const seen = (items.filter(i => /[\uE000-\uF8FF]/.test((I[i.hash].displayProperties || {}).description || ''))).length; console.log('info: artifact items whose description holds private use glyphs:', seen);
const live = S.artifactFamilies({ items, seasons, shared, live: shared[0], now: process.env.D2RC_NOW || Date.now() });
ok(live.current === live.running && live.liveHow === 'shared', 'a live read that reports the one shared definition hash resolves to the running season');
console.log('errors', bad ? ['failed ' + bad] : []);
process.exit(bad ? 1 : 0);
