process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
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
// Saved build from the owner's original screenshot, independently verified against ModRules (hash = value):
const OWNER = { Health: [392767087, 51], Melee: [4244567218, 37], Grenade: [1735777505, 140], Super: [144602215, 72], Class: [1943323491, 70], Weapons: [2996146975, 136] };
const FIX = Object.fromEntries(Object.values(OWNER));
for (const [name, [h, n]] of Object.entries(OWNER)) ok(MR.RULES.statHash[name] === h, 'fixture hash for ' + name + ' matches ModRules');
const v = Object.fromEntries(Object.entries(FIX).map(([h, n]) => ['Stat ' + h, n]));
const split = SV.split(v);
for (const [name, [h, n]] of Object.entries(OWNER)){ ok(split.six[name] === n, name + ' (' + h + ') keeps ' + n); ok(new RegExp('aria-label="' + name + ' ' + n + '[,"]').test(SV.html(v, {})), name + ' is shown as ' + n); }
ok(Object.values(FIX).reduce((a, b) => a + b, 0) === 506, 'fixture sums to 506');
ok(/Total 777/.test(SV.html(v, { totalValue: 777 })), 'caller supplied total is used');
ok(/sv-m-a/.test(SV.html(v, { mark: { Super: 'a' } })) && /archetype stat/.test(SV.html(v, { mark: { Super: 'a' } })), 'archetype mark');
const h = SV.html(v, {});
ok(!/\d{7,}/.test(h), 'no raw hash in output');
ok(/Total 506/.test(h), 'total 506');
const pos = MR.RULES.stats.map(n => h.indexOf('title="' + n + '"'));
ok(pos.every((p, i) => p > -1 && (i === 0 || p > pos[i - 1])), 'ModRules order');
ok(/sv-hi/.test(h), '100+ highlighted');
ok(!/Total/.test(SV.html({ Health: 10, Super: 5 }, {})), 'no total from partial data');
ok(/aria-label="Weapons 0"/.test(SV.html({ Weapons: 0 }, {})), 'zero kept');
console.log(f ? 'FAILED ' + f : 'statview ok'); process.exit(f ? 1 : 0);
