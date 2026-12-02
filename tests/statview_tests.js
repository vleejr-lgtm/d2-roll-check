const SV = require('../statview.js'), MR = require('../modrules.js'); let f = 0;
const ok = (c, m) => { if (!c) { f++; console.log('FAIL', m); } };
// Every one of the six hashes maps to its own name, taken from the authoritative ModRules table (no second copy)
for (const [name, h] of Object.entries(MR.RULES.statHash)){
  ok(SV.norm('Stat ' + h).name === name && SV.norm('Stat ' + h).hash === h, 'Stat ' + h + ' -> ' + name);
  ok(SV.norm(String(h)).name === name, 'bare ' + h + ' -> ' + name);
  ok(SV.norm(name).hash === h, name + ' -> ' + h);
}
ok(SV.norm('Stat 144602215').name === 'Super', 'owner screenshot: Stat 144602215 is Super');
ok(SV.norm('Stat 123456789').name === 'Other stat' && !/\d{6,}/.test(SV.norm('Stat 123456789').name), 'unknown hash is neutral');
// Saved build from the owner's report. ANCHOR: Super (144602215) = 72. The pairing of the other five values with hashes is
// the order of the owner's list and is UNCONFIRMED against the original screenshot (see docs): it is one table, edit it there.
const FIX = { 144602215: 72, 2996146975: 51, 392767087: 140, 1943323491: 70, 1735777505: 136, 4244567218: 37 };
const v = Object.fromEntries(Object.entries(FIX).map(([h, n]) => ['Stat ' + h, n]));
const split = SV.split(v);
for (const [h, n] of Object.entries(FIX)) ok(split.six[MR.STAT_OF[h]] === n, MR.STAT_OF[h] + ' keeps ' + n);
const h = SV.html(v, {});
ok(!/\d{7,}/.test(h), 'no raw hash in output');
ok(/Total 506/.test(h), 'total 506');
const pos = MR.RULES.stats.map(n => h.indexOf('title="' + n + '"'));
ok(pos.every((p, i) => p > -1 && (i === 0 || p > pos[i - 1])), 'ModRules order');
ok(/sv-hi/.test(h), '100+ highlighted');
ok(!/Total/.test(SV.html({ Health: 10, Super: 5 }, {})), 'no total from partial data');
ok(/aria-label="Weapons 0"/.test(SV.html({ Weapons: 0 }, {})), 'zero kept');
console.log(f ? 'FAILED ' + f : 'statview ok'); process.exit(f ? 1 : 0);
