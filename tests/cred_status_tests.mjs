process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
import { credStatus } from '../worker/app/src/credstatus.js';
let f = 0; const ok = (c, m) => { if (!c) { f++; console.log('FAIL', m); } };
const D = 864e5, now = Date.UTC(2026, 11, 1, 12, 0, 0);
const at = ms => now + ms;
ok(credStatus(at(31 * D), now).state === 'normal', '31 days normal');
ok(credStatus(at(30 * D + 1), now).state === 'normal', 'just over 30 days is still normal');
ok(credStatus(at(30 * D), now).state === 'approaching', 'exactly 30 days approaching');
ok(credStatus(at(15 * D), now).state === 'approaching', '15 days approaching');
ok(credStatus(at(15 * D - 1), now).state === 'action', 'just under 15 days: action required');
ok(credStatus(at(7 * D), now).state === 'action', '7 days action required');
ok(credStatus(at(7 * D - 1), now).state === 'critical', 'just under 7 days critical');
ok(credStatus(at(1 * D), now).state === 'critical', '1 day critical');
ok(credStatus(at(1 * D - 1), now).state === 'due-soon', 'under one day due soon');
ok(/hour/.test(credStatus(at(5 * 36e5), now).label), 'due soon counts hours');
ok(credStatus(now, now).state === 'expired', 'at the expiry instant: expired');
ok(credStatus(at(-1), now).state === 'expired', 'after the expiry: expired');
for (const u of [null, undefined, '', 'soon', NaN, {}]) { const r = credStatus(u, now); ok(r.state === 'unknown' && r.cls === 'na' && r.days === null, 'unknown for ' + String(u)); }
ok(credStatus('2027-01-15T00:00:00Z', now).state === 'normal', 'ISO strings parse');
const r = credStatus(at(10 * D), now, 'review');
ok(r.state === 'action' && /Review/.test(r.label) && !/xpire/.test(r.label), 'review date never says expires');
ok(credStatus(at(-D), now, 'review').label === 'Review overdue', 'review overdue wording');
ok(typeof credStatus.toString() === 'string' && !/\bimport\b/.test(credStatus.toString()), 'self-contained for embedding');
console.log(f ? 'FAILED ' + f : 'cred status ok'); process.exit(f ? 1 : 0);
