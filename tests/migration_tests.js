// Import and migration center engine (migration.js, 05I). Run: node tests/migration_tests.js (tests/e2e_migrate_unit.py
// runs it in CI). Synthetic files only (migration_fixtures.js).
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
const fs = require('fs'), path = require('path'), vm = require('vm');
const root = path.join(__dirname, '..'), F = require('./migration_fixtures.js');
const mem = () => { const s = {}; return { s, fail: null, getItem(k){ return k in s ? s[k] : null; }, setItem(k, v){ if (this.fail === k) throw new Error('QuotaExceededError'); s[k] = String(v); }, removeItem(k){ delete s[k]; } }; };
const ctx = { window: {}, localStorage: mem(), sessionStorage: mem(), console, addEventListener: () => {}, crypto: require('crypto').webcrypto, Date, JSON, Math,
  TextEncoder, TextDecoder, URL, URLSearchParams, CompressionStream: globalThis.CompressionStream, DecompressionStream: globalThis.DecompressionStream, btoa, atob, AbortController, setTimeout, clearTimeout, Uint8Array };
ctx.window = ctx; vm.createContext(ctx);
for (const f of ['rating.js', 'rollengine.js', 'weaponeval.js', 'weaponview.js', 'armorview.js', 'loadouts.js', 'loadoutio.js', 'modrules.js', 'armoroptimizer.js', 'buildopt.js', 'migration.js']) vm.runInContext(fs.readFileSync(path.join(root, f), 'utf8'), ctx);
const { Loadouts: L, LoadoutIO: IO, BuildOpt: BO, Migration: M } = ctx;
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c){ pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, x !== undefined ? JSON.stringify(x).slice(0, 600) : ''); } };
const throws = (fn, re) => { try { fn(); return false; } catch (e){ return re.test(e.message); } };
const J = o => JSON.stringify(o);
const read = (name, text) => M.readFile(name, text, { safeParse: IO.safeParse });
const OWNER = 'B1:' + F.ME;

// one browser: localStorage, IndexedDB kv (JSON copies, like structured clone) and the real build store
function browser(owner = OWNER){
  const storage = mem(), db = new Map();
  const kv = { fail: null, async get(k){ return db.has(k) ? JSON.parse(db.get(k)) : undefined; }, async set(k, v){ if (this.fail && this.fail.test(k)) throw new Error('IndexedDB write failed'); db.set(k, JSON.stringify(v)); },
    async cas(k, rev, v){ const c = db.has(k) ? JSON.parse(db.get(k)) : null; if (((c && c.rev) || 0) !== rev) return false; await this.set(k, v); return true; } };
  const locks = {};
  const lock = (n, fn) => { const p = (locks[n] || Promise.resolve()).then(fn); locks[n] = p.catch(() => {}); return p; };
  storage.setItem('acctOwner', owner);
  const B = { owner, storage, db, kv, store: L.makeStore(kv, storage, lock), t: 1800000000000 };
  B.io = { owner, store: B.store, storage, kv, lock, now: () => ++B.t, check: () => { if (storage.getItem('acctOwner') !== owner) throw new Error('The signed-in account changed'); } };
  B.json = k => JSON.parse(storage.getItem(k) || '{}');
  B.env = async (o = {}) => Object.assign({ owner, account: { membershipType: 3, membershipId: F.ME }, linked: [F.ME, F.LINKED], crossSave: false, snap: F.snapshot(), defs: F.defs, plugNames: F.plugNames,
    local: { tags: B.json('tags'), notes: B.json('notes'), optSettings: ((B.json('optSettings').owners) || {})[owner] || {}, rollPrefs: storage.getItem('rollPrefs') ? B.json('rollPrefs') : undefined, archive: await kv.get(M.ARCHIVE(owner)) },
    builds: await B.store.list(owner), LoadoutIO: IO, Loadouts: L, BuildOpt: BO }, o);
  return B;
}
const find = (plan, section, key) => plan.sections[section].find(x => x.key === key);
const byStatus = (plan, section) => plan.counts[section];
const A = n => 'a:' + F.id(n);

(async () => {
  console.log('1. CSV: BOM, quotes, newlines, line endings, limits, hostile text');
  {
    const r = M.parseCsv('﻿a,b,c\r\n1,"x,y","say ""hi""\nsecond"\r\n\r\n2,,\n3,"=1+1",<b>\r4,"unterminated');
    ok(J(r.headers) === '["a","b","c"]' && r.rows.length === 4 && r.rows[0][1] === 'x,y' && r.rows[0][2] === 'say "hi"\nsecond' && r.rows[2][1] === '=1+1' && r.rows[2][2] === '<b>', 'quoted commas, newlines, doubled quotes; CR, LF and CRLF; text stays text', r.rows);
    ok(r.bad.length === 1 && /never ends/.test(r.bad[0].why), 'an unterminated quote is reported', r.bad);
    ok(M.parseCsv('a,b\n"1"x,2\n').bad.length === 1, 'text after a closing quote is reported');
    const wide = M.parseCsv('a\n' + 'z'.repeat(9000) + '\n');
    ok(wide.rows[0][0].length === M.LIMITS.field && wide.bad.length === 1, 'an oversized value is cut and reported');
    ok(M.parseCsv('a,b\n1,' + ','.repeat(500) + '\n').rows[0].length === M.LIMITS.columns, 'columns are bounded');
    ok(throws(() => M.parseCsv('a\n' + '1\n'.repeat(60), { maxRows: 50 }), /More than 50 rows/), 'too many rows: the file is refused, not cut short');
    const p = M.readCsv('Name,Hash,Id,Category,__proto__,constructor\nX,2001,"""' + F.id(1) + '""",KineticSlot,1,2\n');
    ok(p.rows[0].id === F.id(1) && ({}).polluted === undefined, 'DIM\'s quoted id is read as a string; odd column names are harmless', p.rows[0]);
  }
  console.log('2. which spreadsheet it is comes from the column names');
  {
    const w = read('destiny-weapon (3).csv', F.weaponCsv()), a = read('x.csv', F.armorCsv()), g = read('y.csv', F.ghostCsv());
    ok(w.category === 'weapon' && a.category === 'armor' && g.category === 'ghost', 'weapon, armor and Ghost files, whatever the name', [w.category, a.category, g.category]);
    ok(w.rows.length === 5 && w.rows[0].selected.join() === 'Rapid Hit,Kill Clip' && w.rows[0].listed.join() === 'Outlaw' && w.rows[4].id === null && w.rows[1].notes.includes('\n'), 'selected perks (marked) apart from listed ones; id 0 is no id', w.rows[0]);
    ok(read('z.csv', 'foo,bar\n1,2\n').kind === 'error' && read('z.csv', 'Id,Name,Hash\n1,x,2\n').kind === 'error', 'another spreadsheet is refused with a reason');
    const e = read('s.csv', 'Name,Hash,Id,Category\nX,2001,6.91753E+18,KineticSlot\n');
    ok(e.rows[0].id === null && /rounded by a spreadsheet/.test(e.bad[0].why), 'ids rounded by a spreadsheet program are refused', e.bad);
  }
  console.log('3. the DIM backup: every category, separately; Destiny 1, malformed and unknown parts reported');
  const dimText = J(F.dimBackup());
  {
    const d = read('dim-data.json', dimText);
    ok(d.kind === 'dim' && d.loadouts.length === 3 && d.tags.length === 8 && d.hashTags.length === 2 && d.triumphs.length === 2 && d.searches.length === 4 && d.d1 === 3, 'counts by category', { l: d.loadouts.length, t: d.tags.length, h: d.hashTags.length, tr: d.triumphs.length, s: d.searches.length, d1: d.d1 });
    ok(d.bad.loadouts === 1 && d.bad.tags === 1 && d.unknown.includes('watermark') && d.unknown.includes('somethingNew'), 'malformed and unknown', [d.bad, d.unknown]);
    ok(read('big.json', ' '.repeat(10) + '{"tags":[' + '{},'.repeat(60000) + '{}]}').kind === 'error', 'too many records: refused');
    ok(read('x.json', '{nope').kind === 'error' && read('x.json', '{"hello":1}').kind === 'error' && read('x.json', '{"format":"d2rc.account","v":2}').kind === 'error', 'broken, unrelated and newer files refused');
    const pol = read('p.json', '{"tags":[],"settings":{"__proto__":{"polluted":1}}}');
    ok(pol.kind === 'dim' && ({}).polluted === undefined, 'no prototype pollution');
  }
  const files = [read('dim-data.json', dimText), read('dim-data (1).json', dimText), read('destiny-weapon.csv', F.weaponCsv()), read('destiny-armor.csv', F.armorCsv()), read('destiny-ghost.csv', F.ghostCsv())];

  console.log('4. preview: tags and notes');
  const B = browser();
  B.storage.setItem('tags', J({ [F.id(2)]: ['favorite'], [F.id(3)]: ['keep'] }));
  B.storage.setItem('notes', J({ [F.id(2)]: 'my own note' }));
  let plan = M.analyze(files, await B.env());
  {
    ok(plan.files[1].note.startsWith('Identical to dim-data.json'), 'the same file twice is counted once');
    const one = find(plan, 'annotations', A(1));
    ok(one.status === 'new' && one.selected && J(one.writes.map(w => [w.type, w.after])) === J([['tag', ['favorite']], ['note', 'keep forever']]), 'a tag and note for an exact copy: new', one);
    const two = find(plan, 'annotations', A(2));
    ok(two.status === 'conflict' && two.choice === 'mine' && two.writes.length === 0 && two.options.some(o => o.v === 'both'), 'your tag and note differ: a conflict that keeps yours', two);
    ok(/dim-data\.json/.test(two.detail) && /destiny-weapon\.csv/.test(two.detail) && /Here: favorite/.test(two.detail), 'every source is named', two.detail);
    ok(find(plan, 'annotations', A(3)).status === 'unchanged', 'already the same: unchanged (the spreadsheet row names another item and is ignored)', find(plan, 'annotations', A(3)));
    ok(find(plan, 'annotations', A(900)).status === 'unresolved' && !find(plan, 'annotations', A(900)).selectable, 'a dismantled copy: unresolved, never moved to another');
    ok(!find(plan, 'annotations', A(6)) && plan.foreign.tags === 1 && !J(plan.sections).includes('someone else'), 'another account\'s tags are never imported or shown');
    ok(find(plan, 'annotations', A(555)).status === 'unresolved' && !find(plan, 'annotations', 'a:0'), 'missing copies unresolved; placeholder ids name nothing');
    ok(plan.notes.some(n => /placeholder/.test(n)) && plan.notes.some(n => /does not have/.test(n)) && plan.notes.some(n => /never lock, unlock/.test(n)), 'placeholders, unknown tags and the no game change promise are reported', plan.notes);
    const theirs = M.analyze(files, await B.env(), { include: {}, ops: { [A(2)]: { choice: 's0' } } });
    const t2 = find(theirs, 'annotations', A(2)).writes.find(w => w.type === 'tag').after;
    ok(t2.includes('favorite') && t2.includes('junk'), 'taking the file\'s junk tag never removes the favorite that protects the copy', t2);
    const both = M.analyze(files, await B.env(), { include: {}, ops: { [A(2)]: { choice: 'both' } } });
    ok(find(both, 'annotations', A(2)).writes.find(w => w.type === 'note').after.startsWith('my own note\n---\n'), 'keeping both notes keeps yours first');
    ok(!B.storage.getItem('d2rc-never') && J(B.json('tags')) === J({ [F.id(2)]: ['favorite'], [F.id(3)]: ['keep'] }), 'a preview writes nothing');
  }
  console.log('5. preview: builds');
  {
    const list = plan.sections.builds;
    const dawn = list.find(x => x.title === 'Dawn'), gone = list.find(x => x.title === 'Gone gear'), their = list.find(x => x.title === 'Their build');
    ok(list.length === 3 && dawn.status === 'new' && /2 of 2 items are your exact copies/.test(dawn.detail), 'your loadout maps to your exact copies', list.map(x => [x.title, x.status, x.detail]));
    const b = dawn.writes[0].after;
    ok(b.form === L.FORM.OWNED && b.items.every(i => i.res === 'exact') && J(b.mods) === '[6001,6001]' && b.notes === 'Notes for Dawn' && b.ext.dim.createdAt === 1700000000000 && b.ext.dim.id === 'dim-Dawn', 'ids, repeated mods, notes and DIM\'s dates kept', b);
    ok(gone.status === 'new' && gone.writes[0].after.items.every(i => i.res !== 'exact'), 'a missing weapon stays a requirement; nothing is substituted', gone.writes[0].after.items);
    ok(their.status === 'skipped' && !their.selected && !plan.writes.some(w => w.type === 'build' && w.after.name === 'Their build'), 'another profile\'s build is not selected', their);
    const take = M.analyze(files, await B.env(), { include: {}, ops: { [their.key]: { selected: true } } });
    const tb = find(take, 'builds', their.key).writes[0].after;
    ok(tb.form === L.FORM.TEMPLATE && !J(tb).includes(F.id(2)) && !tb.account && !J(tb).includes(F.OTHER), 'taken on purpose: a template with none of their ids', tb);
    const cs = M.analyze([read('d.json', J({ loadouts: [{ platformMembershipId: F.LINKED, destinyVersion: 2, loadout: F.loadout('Linked', [[1, 2001]]) }], tags: [] }))], await B.env({ crossSave: true }));
    ok(cs.sections.builds[0].status === 'new' && cs.sections.builds[0].writes[0].after.items[0].res === 'exact', 'cross save: your other platform\'s loadout maps when the copy is yours', cs.sections.builds[0]);
    const ns = M.analyze([read('d.json', J({ loadouts: [{ platformMembershipId: F.LINKED, destinyVersion: 2, loadout: F.loadout('Linked', [[1, 2001]]) }], tags: [] }))], await B.env({ crossSave: false }));
    ok(ns.sections.builds[0].status === 'skipped', 'without cross save a linked platform\'s loadout is only a template you choose');
  }
  console.log('6. preview: settings, searches, archive');
  {
    const w = find(plan, 'settings', 's:2'), t = find(plan, 'settings', 's:0');
    const s = w.writes[0].after;
    ok(w.status === 'new' && w.selected && s.order[0] === 'Grenade' && s.stats.Grenade.min === 120 && s.stats.Grenade.max === 160 && s.stats.Weapons.min === 90 && s.stats.Health.ignore && s.upgrades.masterwork === 'assume' && s.autoMods === false, 'per class stat targets in DIM\'s order, absent stats ignored', s);
    ok(/Old tier targets were not turned into values/.test(t.detail), 'old tiers are not converted', t.detail);
    const arch = find(plan, 'archive', 'x:settings');
    ok(arch && !arch.selected && J(arch.writes) !== '[]' === false ? true : !arch.selected, 'other settings are only offered for the archive');
    const kept = M.analyze(files, await B.env(), { include: {}, ops: { 'x:settings': { selected: true } } });
    const bag = find(kept, 'archive', 'x:settings').writes[0].after;
    ok(bag.itemSize === 50 && J(bag.organizerColumnsWeapons) === '["icon","name"]' && !/SHOULD-NEVER|dimApiKey|Permission|example\.invalid/.test(J(bag)), 'keys, permissions and addresses are never kept', bag);
    ok(!J(kept).includes('SHOULD-NEVER-BE-KEPT'), 'and appear nowhere in the plan');
    const q = plan.sections.searches, h = plan.sections.history;
    ok(q.length === 2 && q.every(x => x.selected) && h.length === 1 && !h[0].selected, 'saved searches selected; history off by default', [q.length, h.length]);
    ok(/is:weapon/.test(q.find(x => x.title === 'is:weapon tag:keep').detail) && /Plain words/.test(q.find(x => x.title === 'fatebringer').detail), 'DIM search words are marked, not run');
    ok(!J(plan.sections).includes('their search') && plan.foreign.searches === 1, 'another account\'s searches stay out');
    ok(find(plan, 'archive', 'x:itemHashTags') && find(plan, 'archive', 'x:triumphs').title.includes('(2)') && find(plan, 'archive', 'x:unresolved'), 'item type tags, your triumphs and unmatched notes: archive only', plan.sections.archive.map(x => x.title));
    ok(plan.writes.every(x => x.type !== 'archive'), 'nothing is archived unless chosen');
    const off = M.analyze(files, await B.env(), { include: { annotations: false, builds: false }, ops: {} });
    ok(off.writes.length && off.writes.every(x => ['opt', 'search'].includes(x.type)), 'a category turned off writes nothing', M.tally(off.writes));
    const signedOut = M.analyze(files, await B.env({ owner: '', account: null, snap: null }));
    ok(signedOut.writes.length === 0 && !/keep forever|Their build|Notes for Dawn|someone else/.test(J(signedOut.sections)), 'signed out: counts only, nothing personal shown, nothing to write', signedOut.counts);
  }
  console.log('7. spreadsheet comparison');
  {
    const [w, a, g] = plan.recon;
    ok(w.rows === 5 && w.unique === 4 && w.noId === 1 && w.matched === 2 && w.changed === 1 && w.missing === 1, 'weapons matched, changed, missing', w);
    const text = J(w.differences);
    ok(/power 1990 in the file, 2000 now/.test(text) && /in Titan in the file, Vault now/.test(text) && /selected in the file but not now: Rampage/.test(text) && !/Outlaw/.test(text), 'power, place and selected perks; listed alternates are not compared', w.differences);
    ok(a.duplicates === 1 && a.unique === 1 && a.matched === 1 && a.notListed === 2 && g.matched === 1, 'a repeated armor row is one copy; items not in the file are counted, not judged', [a, g]);
    ok(w.notListed === 1, 'weapons you own that the file does not list', w.notListed);
  }
  console.log('8. commit, idempotence, undo with later edits');
  {
    const before = { tags: B.storage.getItem('tags'), notes: B.storage.getItem('notes') };
    const done = await M.commit(B.io, plan.writes, { files: ['dim-data.json'] });
    ok(done.txn.state === 'committed' && done.result.kept === 0, 'committed', done.result);
    const builds = await B.store.list(OWNER);
    ok(builds.length === 2 && builds.every(b => b.provenance.importTxn === done.txn.id) && L.makeStore(B.kv, B.storage).readMirror(OWNER).ids[F.id(1)], 'builds saved; the exact copies are protected', builds.map(b => b.name));
    ok(J(B.json('tags')[F.id(1)]) === '["favorite"]' && B.json('notes')[F.id(2)] === 'my own note' && J(B.json('tags')[F.id(2)]) === '["favorite"]', 'tags written; your conflicting ones untouched');
    ok(B.json('optSettings').owners[OWNER][2].stats.Grenade.min === 120 && Object.keys((await B.kv.get(M.ARCHIVE(OWNER))).searches).length === 2, 'settings and saved searches written');
    const again = M.analyze(files, await B.env());
    ok(again.writes.length === 0 && byStatus(again, 'builds').unchanged === 2 && byStatus(again, 'searches').unchanged === 2 && byStatus(again, 'settings').unchanged === 2, 'importing the same files again changes nothing', again.counts);
    // later edits
    const t = B.json('tags'); t[F.id(1)] = ['keep']; B.storage.setItem('tags', J(t));
    const dawn = builds.find(b => b.name === 'Dawn'); dawn.name = 'Dawn, edited';
    await B.store.save(OWNER, dawn, { mode: 'update', baseRev: dawn.rev });
    const u = await M.undo(B.io, done.txn.id);
    const left = await B.store.list(OWNER);
    ok(u.result.kept === 2 && J(B.json('tags')[F.id(1)]) === '["keep"]' && left.length === 1 && left[0].name === 'Dawn, edited', 'undo keeps what you edited afterwards', [u.result, left.map(b => b.name)]);
    ok(B.json('notes')[F.id(1)] === undefined && J(B.json('tags')[F.id(3)]) === '["keep"]' && B.json('notes')[F.id(2)] === 'my own note' && !B.json('optSettings').owners[OWNER][2] && Object.keys((await B.kv.get(M.ARCHIVE(OWNER))).searches).length === 0, 'everything else is as before', before);
    ok(!L.makeStore(B.kv, B.storage).readMirror(OWNER).ids[F.id(4)] || left[0].items.some(i => i.id === F.id(4)), 'protection follows the builds that remain');
    await M.undo(B.io, done.txn.id).then(() => ok(false, 'undo twice'), e => ok(/nothing to undo/.test(e.message), 'an undone import cannot be undone again'));
  }
  console.log('9. failures: nothing half kept; crash recovery; stale preview; account switch; two tabs');
  for (const [name, arm] of [['notes cannot be saved', b => { b.storage.fail = 'notes'; }], ['the archive cannot be saved', b => { b.kv.fail = /d2rcArchive/; }], ['the build store fails', b => { b.kv.fail = /^loadouts:/; }]]){
    const C = browser(); const p = M.analyze(files, await C.env()); arm(C);
    const err = await M.commit(C.io, p.writes, {}).then(() => null, e => e);
    C.storage.fail = null; C.kv.fail = null;
    const nothing = !Object.keys(C.json('tags')).length && !Object.keys(C.json('notes')).length && !(await C.store.list(OWNER)).length && !(((await C.kv.get(M.ARCHIVE(OWNER))) || {}).searches && Object.keys((await C.kv.get(M.ARCHIVE(OWNER))).searches).length) && !((C.json('optSettings').owners || {})[OWNER] || {})[2];
    ok(err && err.rolledBack && nothing && (await M.journal(C.io)).txns[0].state === 'rolledback', name + ': rolled back completely', err && err.message);
  }
  { const C = browser(); const p = M.analyze(files, await C.env()); C.kv.fail = /d2rcImport/;
    const err = await M.commit(C.io, p.writes, {}).then(() => null, e => e); C.kv.fail = null;
    ok(err && !Object.keys(C.json('tags')).length && !(await C.store.list(OWNER)).length, 'no journal, no write', err && err.message); }
  // crash at every write: the journal stays "committing"; finishing and undoing both converge
  let points = 0, bad = [];
  for (let at = 1; at <= 40; at++){
    const C = browser(); const p = M.analyze(files, await C.env());
    let n = 0, dead = false;
    const trip = () => { if (dead) throw new Error('closed'); if (++n === at){ dead = true; throw new Error('closed'); } };
    const set = C.storage.setItem.bind(C.storage), kset = C.kv.set.bind(C.kv);
    C.storage.setItem = (k, v) => { trip(); set(k, v); };
    C.kv.set = async (k, v) => { trip(); return kset(k, v); };
    const r = await M.commit(C.io, p.writes, {}).then(() => 'done', () => 'died');
    if (r === 'done') break;
    points++;
    C.storage.setItem = set; C.kv.set = kset;
    const open = (await M.journal(C.io)).txns[0];
    if (!open){ if (Object.keys(C.json('tags')).length || (await C.store.list(OWNER)).length) bad.push([at, 'writes without a journal']); continue; }
    if (open.state === 'rolledback') continue;
    if (open.state !== 'committing'){ bad.push([at, open.state]); continue; }
    const blocked = await M.commit(C.io, p.writes, {}).then(() => false, e => /interrupted/.test(e.message));
    if (!blocked) bad.push([at, 'a second import ran over an unfinished one']);
    if (at % 2){
      await M.finish(C.io, open.id);
      const after = M.analyze(files, await C.env());
      if (after.writes.length || (await C.store.list(OWNER)).length !== 2) bad.push([at, 'finish', M.tally(after.writes), (await C.store.list(OWNER)).length]);
    } else {
      await M.undo(C.io, open.id);
      if (Object.keys(C.json('tags')).length || Object.keys(C.json('notes')).length || (await C.store.list(OWNER)).length) bad.push([at, 'undo', C.json('tags')]);
    }
  }
  ok(points >= 6 && !bad.length, points + ' crash points: each can be finished or undone', bad);
  {
    const C = browser(); const p = M.analyze(files, await C.env());
    C.storage.setItem('acctOwner', 'B2:' + F.OTHER);
    const err = await M.commit(C.io, p.writes, {}).then(() => null, e => e);
    ok(err && /account changed/.test(err.message) && !C.storage.getItem('tags') && !C.db.size, 'another account signed in: nothing is written');
    C.storage.setItem('acctOwner', OWNER);
    C.storage.setItem('tags', J({ [F.id(1)]: ['junk'] }));
    const fresh = M.analyze(files, await C.env());
    ok(fresh.signature !== p.signature, 'a change since the preview changes the signature the page compares');
    const out = await M.commit(C.io, p.writes, {});
    ok(out.result.kept >= 1 && J(C.json('tags')[F.id(1)]) === '["junk"]', 'a value changed since is never overwritten, even then', out.result);
    const D = browser(); const pd = M.analyze(files, await D.env());
    const [x, y] = await Promise.all([M.commit(D.io, pd.writes, {}), M.commit(D.io, pd.writes, {})]);
    ok((await D.store.list(OWNER)).length === 2 && x.result.done > 0 && y.result.done === 0, 'the same import from two tabs saves once', [x.result, y.result]);
    ok(M.analyze(files, await C.env()).signature === M.analyze(files, await C.env()).signature, 'the same state gives the same signature');
  }
  console.log('10. private backup and restore on a new device');
  {
    const C = browser(); await M.commit(C.io, M.analyze(files, await C.env(), { include: {}, ops: { 'x:triumphs': { selected: true }, 'x:itemHashTags': { selected: true } } }).writes, {});
    C.storage.setItem('rollPrefs', J({ fav: { [F.id(1)]: 1 }, protect: { [F.id(2)]: 1 }, override: {}, activities: ['gm'] }));
    const t = C.json('tags'); t['6917529999999999999'] = ['keep']; C.storage.setItem('tags', J(t));
    C.storage.setItem('auth', J({ token: 'SECRET-TOKEN' }));
    const backup = M.accountBackup(await C.env());
    const text = J(backup);
    ok(backup.format === M.FORMAT && backup.private && !text.includes('SECRET-TOKEN') && !text.includes('6917529999999999999') && backup.builds.length === 2, 'builds and your own copies\' tags and notes; no token, no other account\'s ids', Object.keys(backup.tags).length);
    const N = browser(); const f = [read('backup.json', text)];
    N.storage.setItem('rollPrefs', J({ fav: {}, protect: { [F.id(3)]: 1 }, override: {}, activities: [] }));
    const p = M.analyze(f, await N.env());
    await M.commit(N.io, p.writes, {});
    ok(J(N.json('tags')) === J(backup.tags) && J(N.json('notes')) === J(backup.notes), 'tags and notes restored', [N.json('tags'), backup.tags]);
    const nb = await N.store.list(OWNER), prefs = N.json('rollPrefs');
    ok(nb.length === 2 && nb.map(b => b.id).sort().join() === backup.builds.map(b => b.id).sort().join() && prefs.protect[F.id(2)] && prefs.protect[F.id(3)] && prefs.fav[F.id(1)], 'builds restored with their ids; protections only added', prefs);
    ok((await N.kv.get(M.ARCHIVE(OWNER))).dim.triumphs['11'] === 1 && N.json('optSettings').owners[OWNER][2].stats.Grenade.min === 120, 'archive and settings restored');
    const again = M.analyze(f, await N.env());
    ok(again.writes.length === 0, 'restoring twice changes nothing', M.tally(again.writes));
    const other = M.analyze(f, await browser('B2:' + F.OTHER).env({ account: { membershipType: 3, membershipId: F.OTHER }, linked: [F.OTHER], snap: { items: {}, sockets: {}, game: {}, chars: [] } }));
    ok(other.writes.length === 0 && other.sections.builds.every(x => x.status === 'skipped') && !other.sections.annotations.length && !other.sections.settings.length, 'another account\'s backup: templates only, none selected', other.counts);
    const rep = J(M.report(p, { done: 3 }));
    ok(!/6917|461168|keep forever|Dawn/.test(rep), 'the report holds counts only', rep.slice(0, 300));
  }
  console.log('11. a large account');
  {
    const big = F.large(); const C = browser();
    let t0 = Date.now();
    const f = [read('dim-data.json', J(big.dim)), read('destiny-weapon.csv', big.csv)];
    const tRead = Date.now() - t0; t0 = Date.now();
    const p = M.analyze(f, await C.env({ snap: big.snap }));
    const tPlan = Date.now() - t0; t0 = Date.now();
    const r = await M.commit(C.io, p.writes, {});
    const tWrite = Date.now() - t0; t0 = Date.now();
    await M.undo(C.io, r.txn.id);
    const tUndo = Date.now() - t0;
    console.log('       1,600 items, 60 builds, 5,000 tags, 3,000 searches: read ' + tRead + ' ms, preview ' + tPlan + ' ms, write ' + tWrite + ' ms, undo ' + tUndo + ' ms');
    ok(p.sections.annotations.length === 5000 && p.sections.builds.length === 60 && p.sections.searches.length === 1500 && p.sections.history.length === 1500, 'every record accounted for', p.counts);
    ok(tRead + tPlan < 8000 && tWrite < 20000 && !(await C.store.list(OWNER)).length && !Object.keys(C.json('tags')).length, 'within bounds, and undone completely');
  }
  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log(e.stack); process.exit(1); });
