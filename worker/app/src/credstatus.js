// Credential lifecycle status (05J, presentation only). A pure function: given a VERIFIED expiry timestamp and "now" it
// says how urgent the renewal is. It reads no storage and has no data source of its own: until the owner approves a
// private metadata store (docs/05j-credential-lifecycle-proposal.md) nothing feeds it, and the dashboard shows every
// credential as "Not tracked". Unknown, missing or unparseable dates are never healthy and never invented.
//
// Bands (owner spec): more than 30 days left = normal; 15 to 30 = approaching; 7 to 14 = action required;
// 1 to 6 = critical; under one day = due soon; at or after the expiry instant = expired.
// A rotation REVIEW date is not an expiry: pass kind 'review' and the words say "review due", never "expires".
//
// The dashboard embeds this function's own source text (credStatus.toString()), so it must stay self-contained:
// no imports, no outer references.
export function credStatus(expiresAt, now, kind){
  const review = kind === 'review';
  const t = typeof expiresAt === 'number' ? expiresAt : Date.parse(expiresAt);
  if (expiresAt == null || expiresAt === '' || !Number.isFinite(t)) return { state: 'unknown', cls: 'na', label: 'Unknown: needs verification', ms: null, days: null };
  const ms = t - now;
  if (ms <= 0) return { state: 'expired', cls: 'bad', label: review ? 'Review overdue' : 'Expired', ms, days: 0 };
  const day = 864e5, days = Math.floor(ms / day);
  if (ms < day){ const h = Math.max(1, Math.floor(ms / 36e5)); return { state: 'due-soon', cls: 'bad', label: (review ? 'Review due in ' : 'Due soon: ') + h + (h === 1 ? ' hour' : ' hours'), ms, days: 0 }; }
  const n = days + ' ' + (days === 1 ? 'day' : 'days');
  if (ms > 30 * day) return { state: 'normal', cls: 'good', label: (review ? 'Review in ' : '') + n, ms, days };
  if (ms >= 15 * day) return { state: 'approaching', cls: 'warn', label: (review ? 'Review in ' : 'Approaching: ') + n, ms, days };
  if (ms >= 7 * day) return { state: 'action', cls: 'warn', label: (review ? 'Review in ' : 'Action required: ') + n, ms, days };
  return { state: 'critical', cls: 'bad', label: (review ? 'Review in ' : 'Critical: ') + n, ms, days };
}
