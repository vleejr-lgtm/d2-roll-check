// 05L mutation audit guard: every player side file that names a Bungie write path is listed here with its class.
// A new write path in a new place fails this test until it is classified (and, for class R, reviewed + read back).
//  R = reviewed: select -> preview/confirm -> one apply -> read back (Apply, in-game slots, perk panel, roll card pending apply, Armor mods)
//  D = direct, one named button or one deliberate gesture on one item (Pull, Vault, Lock, Equip, drag onto a slot); gated by
//      gameChangesOn through core.js bungie(); never from a selection, load, import or refresh
//  P = postmaster pull / vault (named buttons, bulk asks first)
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..');
const EXPECT = {
  'applyloadout.js': { n: 4, c: 'R' }, 'gameloadouts.js': { n: 1, c: 'R' }, 'perkpanel.js': { n: 1, c: 'R' },
  'core.js': { n: 3, c: 'D' }, 'stream.js': { n: 4, c: 'P/R' }, 'armor.html': { n: 2, c: 'R/D' },
  'character.html': { n: 2, c: 'D' }, 'index.html': { n: 1, c: 'D' }
};
let bad = 0; const fail = m => { bad++; console.log('FAIL', m); };
const files = fs.readdirSync(ROOT).filter(f => /\.(js|html)$/.test(f));
for (const f of files) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  const n = (src.match(/['"]\/Destiny2\/Actions\/[A-Za-z]+\/(?:[A-Za-z]+\/)?['"]|['"]\/Destiny2\/Actions\/Loadouts\/['"]/g) || []).length;
  if (n && !EXPECT[f]) fail(f + ' names ' + n + ' Bungie write path(s) and is not classified in tests/mutation_audit_tests.js');
  if (EXPECT[f] && n !== EXPECT[f].n) fail(f + ' has ' + n + ' write path(s), expected ' + EXPECT[f].n + ' (' + EXPECT[f].c + '): classify the change');
}
// the one dispatch guard and the subclass refusal stay in place
const core = fs.readFileSync(path.join(ROOT, 'core.js'), 'utf8');
if (!core.includes('.test(path)) gcAssert()')) fail('core.js bungie() no longer asserts Allow In-Game Changes for every Actions path');
if (!/assertTransferable/.test(core)) fail('core.js assertTransferable (subclass never moved) missing');
console.log(bad ? bad + ' failure(s)' : 'mutation audit: all write paths classified');
process.exit(bad ? 1 : 0);
