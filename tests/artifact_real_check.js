// 05L artifact remediation: checks Studio's artifact data model against the REAL Bungie manifest tables. Needs the tables
// downloaded by hand into a folder (never committed: Bungie definitions are not republished here): set D2RC_MANIFEST_DIR to a
// folder holding DestinyInventoryItemDefinition.json (items.json), DestinySeasonDefinition.json, DestinyPlugSetDefinition.json
// and DestinyArtifactDefinition.json. Without it the test says so and passes (CI has no such folder).
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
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
  ok(model.socketMax === 7 && model.max === 7 && model.tiers.map(t => t.slots).join('/') === '2/3/2' && model.cumulative, nm + ': 2/3/2 sockets listed (7), limit 7 = the perk sockets, cumulative plug sets');
  const t1 = model.tiers[0].perks.map(p => p.hash), t3 = model.tiers[2].perks.map(p => p.hash);
  ok(S.checkArtifact({ hash: f.pick, unlocked: t1.slice(0, 7) }, model).ok, nm + ': all 7 tier 1 perks fit the 7 sockets (a tier 1 perk can sit in any tier)');
  ok(S.checkArtifact({ hash: f.pick, unlocked: t3.slice(0, 3) }, model).issues.some(i => i.level === 'error' && /No free perk socket/.test(i.text)), nm + ': 3 perks only the last socket group offers: no free socket (error)');
  ok(!S.checkArtifact({ hash: f.pick, unlocked: all.slice(0, 8) }, model).ok && S.checkArtifact({ hash: f.pick, unlocked: all.slice(0, 8) }, model).issues.some(i => i.level === 'error'), nm + ': 8 perks are an error (the limit is the perk sockets, as in DIM)');
  const txt = [model.about].concat(all.map(h => I[h].displayProperties.description)).join(' ');
  ok(!/[\uE000-\uF8FF]/.test(S.cleanText(txt)) && !/\[[A-Za-z' ]+\]/.test(S.cleanText(txt)), nm + ': description has no bracket tokens or private use glyphs after cleaning', S.cleanText(model.about));
}
// the one shared definition row is the CURRENT artifact's whole tree: five point tiers, its last three tiers are the socketed copy's perks
const ROWS = rd('DestinyArtifactDefinition.json'), rowH = shared[0], row = ROWS[rowH];
ok(shared.length === 1 && !!row, 'every artifact item points at one shared definition row', shared);
const cover = R.families.filter(f => f.source === 'socketed').map(f => [f.name, S.rowCovers(row, S.socketTiers(I[f.perkHash], PS, I).tiers.flatMap(t => t.perks))]);
ok(cover.filter(x => x[1]).map(x => x[0]).join() === 'Encrypted Data Disk' && cover.length >= 7, 'the row covers the current artifact only (' + cover.filter(x => x[1]).map(x => x[0]).join() + '); the other ' + (cover.length - 1) + ' socketed artifacts keep their socket tiers', cover);
const rt = row.tiers.map(t => t.items.length + '@' + t.minimumUnlockPointsUsedRequirement).join(' ');
ok(rt === '7@0 7@3 7@5 7@7 7@10', 'the current tree: five tiers with the point requirements 0/3/5/7/10 (perks per tier@points ' + rt + ')');
// owner decision Dec 6 2026 (a model CORRECTION, not a loosened check): the old point tree cannot describe what is selectable. Its tiers 1 and 2
// (14 perks) are offered by no plug set of any socket in the manifest, and its prerequisites (3, 5, 7, 10 earlier perks) cannot be met without them.
{ const cur = R.families.find(f => f.name === 'Encrypted Data Disk'), it = I[cur.perkHash], model = S.socketModel(it, PS, I, null, { aliases: cur.hashes.concat(rowH) });
  const rowT = row.tiers.map(t => t.items.map(x => x.itemHash)), rowOnly = rowT[0].concat(rowT[1]), offered = new Set(model.tiers.flatMap(t => t.perks.map(p => p.hash)));
  const everyOffer = new Set(); for (const e of Object.values(PS)) for (const x of e.reusablePlugItems || []) everyOffer.add(x.plugItemHash);
  ok(rowOnly.length === 14 && rowOnly.every(h => !everyOffer.has(h)), 'the 14 tier 1 and 2 perks of the shared row appear in no plug set of any socket (' + rowOnly.length + ' perks)');
  ok(offered.size === 21 && rowOnly.every(h => !offered.has(h)) && rowT[2].concat(rowT[3], rowT[4]).every(h => offered.has(h)), 'the current artifact offers exactly 21 perks = the row tiers 3 to 5; none of the 14 is offered');
  ok(model.max === 7 && model.rule === 'sockets', 'the current artifact is a flat socket pool with limit 7 (the perk sockets), like every other artifact (DIM: Artifact Perk 7/7)');
  const three = rowT[2].slice(0, 3), rowModel = (() => { const pd = {}; row.tiers.forEach(t => t.items.forEach(x => { pd[x.itemHash] = I[x.itemHash]; })); return S.artifactModel(Object.assign({}, row, { hash: rowH }), pd, { artifactHash: rowH, pointsAcquired: 12, tiers: [] }); })();
  ok(S.checkArtifact({ hash: rowH, unlocked: three }, rowModel).issues.some(i => i.level === 'error' && /Tier 3 needs 5/.test(i.text)) && S.checkArtifact({ hash: cur.pick, unlocked: three }, model).ok, 'the contradiction that made the old model wrong: three tier 3 perks fail the row prerequisites (needs 5 earlier perks) yet fit three sockets');
  const dimOK = sel => sel.length <= 7, plan7 = [...offered].slice(0, 7), plan8 = [...offered].slice(0, 8);
  ok(S.checkArtifact({ hash: cur.pick, unlocked: plan7 }, model).ok === dimOK(plan7) && S.checkArtifact({ hash: cur.pick, unlocked: plan8 }, model).ok === dimOK(plan8), 'seven offered perks are valid, eight are not: the same answer as the DIM count rule');
  const saved = { hash: rowH, unlocked: rowOnly.slice(0, 2).concat([...offered].slice(0, 3)) }, cs = S.checkArtifact(saved, model);
  ok(cs.ok && cs.issues.some(i => i.level === 'warn' && /not offered by any perk socket/.test(i.text)), 'a saved plan with row only perks (under the shared hash) is kept, flagged for review and not blocked');
  const st = S.perkStates({ hash: cur.pick, unlocked: [...offered].slice(0, 7) }, model);
  ok(Object.keys(st).length === 21 && Object.values(st).filter(x => x.state === 'locked').length === 14 && Object.values(st).filter(x => x.state === 'selected').length === 7, 'at 7 of 7 the other 14 offered perks stay visible and locked, the 7 chosen stay selected'); }
const none = R.families.filter(f => f.source === 'none'); ok(none.length > 0 && none.every(f => f.season), none.length + ' earlier artifacts have no perk data in the manifest: listed, not plannable, e.g. ' + none.slice(0, 2).map(f => f.name).join(', '));
const scep = R.families.find(f => f.name === 'Ascendant Scepter'); ok(scep && scep.season.number === 20, 'Ascendant Scepter (one record carries the wrong season hash) is season 20', scep && scep.season);
const seen = (items.filter(i => /[\uE000-\uF8FF]/.test((I[i.hash].displayProperties || {}).description || ''))).length; console.log('info: artifact items whose description holds private use glyphs:', seen);
const live = S.artifactFamilies({ items, seasons, shared, live: shared[0], now: process.env.D2RC_NOW || Date.now() });
ok(live.current === live.running && live.liveHow === 'shared', 'a live read that reports the one shared definition hash resolves to the running season');
// DIM (ArtifactPlugDrawer.tsx) read as a reference: the limit is the number of sockets that have a plug set (the reset socket 1383699646 left out),
// a perk fits while plugCounts[perk] > selected perks whose count is not larger. Every socketed artifact must agree with our model, whatever its count.
{
  const dimMax = it => ((it.sockets || {}).socketEntries || []).filter(e => e.reusablePlugSetHash && e.socketTypeHash !== 1383699646).length;
  const rows = [];
  for (const f of R.families.filter(x => x.source === 'socketed')){
    const it = I[f.perkHash], model = S.socketModel(it, PS, I, null), dm = dimMax(it);
    const counts = {}; for (const e of it.sockets.socketEntries) if (e.reusablePlugSetHash && e.socketTypeHash !== 1383699646) for (const x of (PS[e.reusablePlugSetHash] || {}).reusablePlugItems || []) counts[x.plugItemHash] = (counts[x.plugItemHash] || 0) + 1;
    const perks = model.tiers.flatMap(t => t.perks.map(p => p.hash)); let agree = true;
    for (let k = 0; k < 40 && agree; k++){   // random plans: DIM's count rule and our placement must say the same
      const sel = perks.filter(() => Math.random() < 0.3);
      const dimAllowed = sel.length <= dm && sel.every(h => counts[h] >= sel.filter(s => counts[s] <= counts[h]).length);
      agree = dimAllowed === S.checkArtifact({ hash: it.hash, unlocked: sel }, model).ok; }
    rows.push(f.name + ' limit ' + model.max); ok(model.max === dm && agree, f.name + ': limit ' + model.max + ' = DIM socket count ' + dm + ', our placement agrees with the DIM count rule on random plans');
  }
  console.log('info: limits by artifact: ' + rows.join(' | '));
}
{ const e0 = S.eligibility(R, []), e1 = S.eligibility(R, R.families.filter(f => ["Hunter's Journal", "Implement of Curiosity", "Acolyte's Staff"].includes(f.name)).flatMap(f => f.hashes));
  ok(e0.list.length === 1 && e0.list[0].name === 'Encrypted Data Disk', 'real manifest, empty inventory: only the current artifact is usable (' + R.families.length + ' exist in the manifest)');
  ok(e1.list.map(f => f.name).join() === "Encrypted Data Disk,Implement of Curiosity,Hunter's Journal", 'real manifest, inventory holding three: the two with perk sockets are usable, the one without perk data is not; newest first', e1.list.map(f => f.name)); }
console.log('errors', bad ? ['failed ' + bad] : []);
process.exit(bad ? 1 : 0);
