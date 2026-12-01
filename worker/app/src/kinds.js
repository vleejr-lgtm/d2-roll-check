// What may be synced, and the shape each record must have. Anything else is refused: no live inventory, no manifest,
// no credentials, no security settings (in-game change switches are never a synced record).
import '../../../loadouts.js';   // the saved build model (d2rc.loadout), the same one the website uses

const L = () => globalThis.Loadouts;
const SECRETISH = /"(?:access_token|refresh_token|client_secret|authorization|api_?key|cookie)"\s*:/i;
const str = (v, max) => typeof v === 'string' && v.length <= max;
const plain = v => !!v && typeof v === 'object' && !Array.isArray(v);

export const KINDS = {
  build: { max: 65536, count: 500, id: /^lo_[a-z0-9_]{6,60}$/, check(id, b, owner){
    if (b.schema !== 'd2rc.loadout' || b.v !== 1 || b.id !== id) return 'not_a_build';
    if (b.form !== 'owned' && b.form !== 'template') return 'not_a_build';
    if (b.account != null){
      if (b.form !== 'owned' || !plain(b.account)) return 'wrong_account';
      if (b.account.membershipId != null && String(b.account.membershipId) !== owner.split(':')[1]) return 'wrong_account';
    }
    try { L().normalize(b); } catch { return 'not_a_build'; }
    return null;
  } },
  tag: { max: 1024, count: 5000, id: /^\d{1,20}$/, check: (id, b) => Object.keys(b).join() === 'tags' && Array.isArray(b.tags) && b.tags.length <= 12 && b.tags.every(t => str(t, 40)) ? null : 'not_a_tag' },
  note: { max: 8192, count: 5000, id: /^\d{1,20}$/, check: (id, b) => Object.keys(b).join() === 'note' && str(b.note, 2000) ? null : 'not_a_note' },
  setting: { max: 16384, count: 20, id: /^(rollPrefs|optSettings)$/, check: (id, b) => Object.keys(b).join() === 'value' ? null : 'not_a_setting' },
  search: { max: 1024, count: 200, id: /^[A-Za-z0-9_-]{1,64}$/, check: (id, b) => Object.keys(b).join() === 'q' && str(b.q, 500) ? null : 'not_a_search' }
};
// returns { text } to store, or { error }
export function checkBody(kind, id, body, owner){
  const K = KINDS[kind];
  if (!plain(body)) return { error: 'bad_body' };
  const text = JSON.stringify(body);
  if (new TextEncoder().encode(text).length > K.max) return { error: 'too_large' };
  if (SECRETISH.test(text)) return { error: 'credentials_refused' };
  const error = K.check(id, body, owner);
  return error ? { error } : { text };
}
