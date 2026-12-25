process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
const AO = require('../armoroptimizer.js'); let f = 0;
const ok = (c, m) => { if (!c) { f++; console.log('FAIL', m); } };
ok(JSON.stringify(AO.PROFILES) === '["eco","balanced","turbo"]', 'three profiles');
for (const cores of [1, 2, 4, 8, 16, 32]) {
  const e = AO.workerCount('eco', cores), b = AO.workerCount('balanced', cores), t = AO.workerCount('turbo', cores);
  ok(e === 1, 'eco is one worker at ' + cores + ' cores');
  ok(b >= 1 && b <= 2 && b <= Math.max(1, cores - 1), 'balanced at most two and a core spare at ' + cores + ' cores (' + b + ')');
  ok(t >= b && t <= 4 && t <= Math.max(1, cores - 1), 'turbo at most four, never all cores, at ' + cores + ' cores (' + t + ')');
}
ok(AO.workerCount('balanced', 8) === 2 && AO.workerCount('turbo', 8) === 4 && AO.workerCount('turbo', 2) === 1, 'known values');
ok(AO.workerCount('balanced', 8, 2) === 1, 'a 2 GB device runs balanced on one worker');
ok(AO.workerCount('bogus', 8) === 2, 'unknown profile falls back to balanced');
console.log(f ? 'FAILED ' + f : 'worker profiles ok'); process.exit(f ? 1 : 0);
