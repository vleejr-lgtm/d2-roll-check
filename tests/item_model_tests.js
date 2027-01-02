// The shared weapon item model (itemmodel.js, Milestone 06): socket classification, perk columns and the roll card rows
// that the full detail view and the roll card both use. Fixtures only: no DOM, no requests.
process.exitCode = 97;
const M = require('../itemmodel.js');
let failed = 0;
const check = (c, m) => { console.log((c ? 'ok   ' : 'FAIL ') + m); if (!c) failed++; };
const eq = (a, b, m) => check(JSON.stringify(a) === JSON.stringify(b), m + (JSON.stringify(a) === JSON.stringify(b) ? '' : ' got ' + JSON.stringify(a)));

const plug = (name, type, cat) => ({ displayProperties: { name, icon: '/i.png' }, itemTypeDisplayName: type, plug: { plugCategoryIdentifier: cat } });
const P = {
  1: plug('Smallbore', 'Barrel', 'barrels'), 2: plug('Corkscrew', 'Barrel', 'barrels'), 3: plug('Tac Mag', 'Magazine', 'magazines'),
  4: plug('Rampage', 'Trait', 'frames'), 5: plug('Enhanced Rampage', 'Enhanced Trait', 'frames'), 6: plug('Kill Clip', 'Trait', 'frames'),
  7: plug('Firefly', 'Trait', 'frames'), 8: plug('Suros Synergy', 'Origin Trait', 'origins'),
  20: plug('Minor Spec', 'Weapon Mod', 'v400.weapon.mod_damage'), 21: plug('Tier 9: Range', 'Masterwork', 'v400.plugs.weapons.masterworks.stat.range'),
  22: plug('Empty Socket', 'Perk', 'frames'), 23: plug('Kill Tracker', 'Tracker', 'v400.plugs.weapons.masterworks.trackers'),
  24: plug('Default Shader', 'Shader', 'shader'), 25: plug('Adaptive Frame', 'Intrinsic', 'intrinsics')
};
const types = { 100: { plugWhitelist: [{ categoryIdentifier: 'barrels' }] }, 101: { plugWhitelist: [{ categoryIdentifier: 'v400.weapon.mod_damage' }] },
  102: { plugWhitelist: [{ categoryIdentifier: 'v400.plugs.weapons.masterworks.stat.range' }] }, 103: { plugWhitelist: [{ categoryIdentifier: 'v400.plugs.weapons.masterworks.trackers' }] } };
const entry = (t, extra) => Object.assign({ socketTypeHash: t }, extra);
const def = { sockets: { socketCategories: [{ socketCategoryHash: M.CAT_INTRINSIC, socketIndexes: [0] }, { socketCategoryHash: M.CAT_PERKS, socketIndexes: [1, 2, 3, 4, 5] }],
  socketEntries: [entry(100, { singleInitialItemHash: 25 }), entry(100, { randomizedPlugSetHash: 501 }), entry(100, { reusablePlugItems: [{ plugItemHash: 3 }] }),
    entry(100, { randomizedPlugSetHash: 502 }), entry(100, { singleInitialItemHash: 8 }), entry(103, { singleInitialItemHash: 23 }), entry(101), entry(102)] } };
const sets = { 501: { reusablePlugItems: [{ plugItemHash: 1 }, { plugItemHash: 2, currentlyCanRoll: false }] },
  502: { reusablePlugItems: [{ plugItemHash: 4 }, { plugItemHash: 5 }, { plugItemHash: 6 }, { plugItemHash: 22 }] } };

const plan = M.socketPlan(def, types);
eq([plan.perkIdx, plan.intrIdx, plan.modIdx, plan.mwIdx, [...plan.trackers]], [[1, 2, 3, 4, 5], [0], 6, 7, [5]], 'socket plan: perk, intrinsic, mod, masterwork and tracker sockets');
const bare = M.socketPlan(def, {});
eq([bare.modIdx, bare.mwIdx, bare.trackers.size], [-1, -1, 0], 'no socket type information: nothing is guessed from the weapon');
eq(M.socketPlan({}, {}).perkIdx, [], 'a definition without sockets has no perk sockets');

const raw = item => plan.perkIdx.filter(k => !plan.trackers.has(k)).map(k => ({ socketIndex: k, pool: M.pool(plan.entries[k], sets, true, item, k) }));
const view = (item) => { const r = M.columns(raw(item), P, item, plan.modIdx, plan.mwIdx); return { labels: r.columns.map(c => c.label), opts: r.columns.map(c => c.opts), enh: r.columns.map(c => c.optsEnh), enhAvail: r.enhAvail }; };
eq(view(null), { labels: ['Barrel', 'Magazine', 'Perk 1', 'Origin'], opts: [[1], [3], [4, 6], [8]], enh: [[1], [3], [5, 6], [8]], enhAvail: true },
  'a weapon not owned: only what can still roll, enhanced and normal as one option, empty plugs left out');
const normal = { owned: { 1: [2], 3: [4, 7] }, cur: { 1: 2, 3: 4 } };
eq(view(normal).opts, [[1, 2], [3], [4, 6, 7], [8]], 'a copy adds its own plugs, also one that no longer drops or is not in the set');
const crafted = { owned: { 3: [5] }, cur: { 3: 5 } };
eq([view(crafted).opts[2], view(crafted).enh[2]], [[5, 6], [5, 6]], 'a copy with the enhanced version (crafted or enhanced) shows that version in both states');
eq([view(normal).opts[2][0], view(crafted).opts[2][0]], [4, 5], 'two copies of one weapon keep their own versions');
const fixed = M.columns([{ socketIndex: 1, pool: [1] }], P, null, -1, -1);
eq([fixed.columns[0].opts, fixed.enhAvail], [[1], false], 'fixed perks (an exotic) make one option and no Enhanced toggle');
eq(M.columns([{ socketIndex: 1, pool: [999, 22, 20, 21, 24] }], P, null, -1, -1).columns, [], 'unknown definitions, empty, mod, masterwork and shader plugs never make a column');
eq(M.pool({}, {}, true, null, 0), [], 'a socket with nothing listed has an empty pool');
eq(M.fallbackSockets(-1, -1, { cur: { 6: 20, 7: 21 } }, P), { modIdx: 6, mwIdx: 7 }, 'without socket types the copy shows which socket is the mod and the masterwork');
eq(M.fallbackSockets(-1, -1, null, P), { modIdx: -1, mwIdx: -1 }, 'and with no copy they stay unknown');

const names = h => (P[h] || { displayProperties: { name: '' } }).displayProperties.name;
const st = (k, key, item, sel) => { const s = M.optionState(k, M.normName(key), item, sel, names); return [s.onCopy, s.current, s.selected]; };
eq(st(3, 'Rampage', normal, 4), ['yes', true, true], 'on this copy, installed and selected');
eq(st(3, 'Firefly', normal, 4), ['yes', false, false], 'on this copy, not installed');
eq(st(3, 'Rampage', crafted, 4), ['yes', true, true], 'the enhanced version counts as the same perk');
eq(st(3, 'Kill Clip', normal, 6), ['no', false, true], 'a preview pick this copy does not have');
eq(st(4, 'Suros Synergy', { owned: {}, cur: {} }, 8), ['unknown', false, true], 'nothing known about the socket of the copy is unknown, never "not on it"');
eq(st(3, 'Rampage', null, 4), ['none', false, true], 'no copy at all');

const R = h => P[h] ? { h, n: names(h), t: P[h].itemTypeDisplayName, cat: P[h].plug.plugCategoryIdentifier } : null;
const src = { sockets: [{ plugHash: 25 }, { plugHash: 1 }, { plugHash: 20 }, { plugHash: 24 }, { plugHash: 4, isVisible: false }, { plugHash: 999 }, {}],
  reuse: { 1: [{ plugItemHash: 1, canInsert: true, enabled: true }, { plugItemHash: 2, canInsert: false, enabled: true }] } };
const sum = rows => rows.map(r => [r.ix, r.kind, r.set, r.opts.map(o => [o.h, o.can])]);
eq(sum(M.rows(src, R, [null, null, { reusablePlugSetHash: 9 }])), [[0, 'frame', 0, []], [1, 'perk', 0, [[1, true], [2, false]]], [2, 'mod', 9, []]],
  'roll card rows: frame, a switchable perk column, an editable mod; shader, hidden, unknown and empty sockets left out');
eq(sum(M.rows(Object.assign({ vendor: true }, src), R, [null, null, { reusablePlugSetHash: 9 }])), [[0, 'frame', 0, []], [1, 'perk', 0, [[1, false], [2, false]]], [2, 'mod', 0, []]],
  'vendor stock: nothing can be switched and no mod is editable');
eq(sum(M.rows({ sockets: [{ plugHash: 1 }], reuse: {} }, R, [])), [[0, 'mod', 0, []]], 'no reusable plug data: the installed plug only, no invented choices');
eq([M.liteCat('Origin Trait'), M.liteCat('Shader'), M.liteCat('Trait'), M.SKIP_PLUG.test(M.liteCat('Shader'))], ['origin', 'shader', '', true], 'categories guessed from the item list type names');

// every page that loads the roll card loads the model first
const fs = require('fs'), path = require('path'), dir = path.join(__dirname, '..');
const pages = fs.readdirSync(dir).filter(f => f.endsWith('.html')).filter(f => /<script src="stream\.js/.test(fs.readFileSync(path.join(dir, f), 'utf8')));
const late = pages.filter(f => { const t = fs.readFileSync(path.join(dir, f), 'utf8'), m = t.indexOf('<script src="itemmodel.js?v=__BUILD__">'); return m < 0 || m > t.indexOf('<script src="core.js') || m > t.indexOf('<script src="stream.js'); });
check(pages.length >= 10 && !late.length, 'itemmodel.js is loaded before core.js and stream.js on every page with the roll card (' + pages.length + ' pages) ' + late);
// the shared view (itemeditor.js) sits between the model and the pages' own scripts on the same pages
const noView = pages.filter(f => { const t = fs.readFileSync(path.join(dir, f), 'utf8'), m = t.indexOf('<script src="itemmodel.js?v=__BUILD__">'), v = t.indexOf('<script src="itemeditor.js?v=__BUILD__">'); return v < m || v < 0 || v > t.indexOf('<script src="core.js'); });
check(!noView.length, 'itemeditor.js is loaded after itemmodel.js and before core.js on every one of them ' + noView);
{ // copyState: what one perk is on one copy, never "not on it" without Bungie's data
  const nameOf = h => ({ 1: 'Outlaw', 2: 'Rampage', 3: 'Kill Clip', 4: 'Enhanced Outlaw' })[h] || '';
  const st = (copy, key) => M.copyState(3, M.normName(key), copy, nameOf);
  const copy = { cur: { 3: 1 }, reuse: { 3: [{ h: 4, can: true }, { h: 2, can: false }] } };
  check(st(copy, 'Outlaw').installed && st(copy, 'Outlaw').state === 'available', 'copyState: installed perk, either version of it');
  check(st(copy, 'Rampage').state === 'listed' && !st(copy, 'Rampage').installed, 'copyState: on the copy but not selectable');
  check(st(copy, 'Kill Clip').state === 'no', 'copyState: not on the copy when its data says so');
  check(st({ cur: { 3: 1 }, reuse: null }, 'Kill Clip').state === 'unknown' && st({ cur: { 3: 1 }, reuse: null }, 'Outlaw').installed, 'copyState: no reusable plug data is unknown, the installed perk is still known');
  check(st(null, 'Outlaw').state === 'none', 'copyState: no copy');
}

console.log(failed ? failed + ' failed' : 'all item model checks passed');
process.exit(failed ? 1 : 0);
