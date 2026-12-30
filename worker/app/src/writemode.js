/* The global switch for changes in the game, on top of WRITES_ENABLED and each account's own setting. It is one reserved
   row of game_changes (owner '*'), read from the database by every check and never kept in memory, so turning it needs no
   deployment and no rollback.
     3  EVERYONE: every account that turned changes on for itself
     2  OWNER_ONLY: only the accounts in ADMIN_BNET_IDS, told apart by the Bungie id of the sign-in, never by the request
     anything else, no row, or a database that cannot be read: OFF
   The numbers are not 1, which is what a player's own row holds: a statement that sets every row on by mistake closes it.
   Off stops every change whose last check comes after it. A change that passed that check is already on its way: it is not
   cancelled and ends ok, refused or ambiguous as ever. See docs/write-control.md. */
import { limit } from './limits.js';

export const MODE_ROW = '*';
export const MODES = { off: 0, owner: 2, everyone: 3 };
export const modeName = v => v === MODES.everyone ? 'everyone' : v === MODES.owner ? 'owner' : 'off';
const owners = env => String(env.ADMIN_BNET_IDS || '').split(',').map(x => x.trim()).filter(x => /^\d+$/.test(x));
export const ownerCount = env => owners(env).length;
export const ownerList = env => ',' + owners(env).join(',') + ',';   // for the same rule in SQL
export const modeAllows = (env, v, bnetId) => v === MODES.everyone || (v === MODES.owner && !!bnetId && owners(env).includes(String(bnetId)));

// Longer than any change can take (the reads before it, a token renewal, 20 s for the send, the record)
export const STALE_MS = 120000;
/* A change the server claimed and never finished: it was stopped (a CPU limit, a crash) or could not store what happened.
   Its history cannot be trusted, so the account gets no further change until the owner says "checked" for it. That is its own
   act, never part of setting the switch: turning changes off in an emergency must not hide what caused it. The row '*checked'
   holds the time of the newest unfinished change the owner had seen; anything claimed after that still counts. */
export const CHECKED_ROW = '*checked';
export const CHECKED_SQL = "COALESCE((SELECT updated_at FROM game_changes WHERE owner = '" + CHECKED_ROW + "'), 0)";
export const staleSql = (owner, before) => "u.owner = " + owner + " AND u.outcome = 'pending' AND u.at < ?" + before + ' AND u.at > ' + CHECKED_SQL;
export const unresolvedSql = (owner, before) => 'EXISTS (SELECT 1 FROM action_ops u WHERE ' + staleSql(owner, before) + ')';
// open for the session with this id hash (?hash), with the owner list (?list)
export const openSql = (hash, list) => "EXISTS (SELECT 1 FROM game_changes m, sessions z WHERE m.owner = '*' AND z.id_hash = ?" + hash +
  ' AND (m.allow = ' + MODES.everyone + ' OR (m.allow = ' + MODES.owner + ' AND instr(?' + list + ", ',' || z.bnet_id || ',') > 0)))";

export const modeValue = async db => { const r = await db.prepare("SELECT allow FROM game_changes WHERE owner = '*'").first(); return r ? r.allow : 0; };

// every account's unfinished changes since the last review: what the console shows and the alert counts
export const unresolvedCount = async (deps, env) => (await env.DB.prepare(
  "SELECT COUNT(*) AS n, MAX(u.at) AS last FROM action_ops u WHERE u.outcome = 'pending' AND u.at < ?1 AND u.at > " + CHECKED_SQL)
  .bind(deps.now() - STALE_MS).first());

/* Prepared, and silent until the owner sets the secret ALERT_WEBHOOK_URL (a private Discord channel). A count only: no
   account, item or operation. At most one try an hour (a failed send is not repeated sooner), tried when a paused account asks
   for a change and in the daily run. It never breaks what called it. */
export async function alertUnresolved(deps, env){
  const url = String(env.ALERT_WEBHOOK_URL || '');
  if (!/^https:\/\/(discord\.com|discordapp\.com)\/api\/webhooks\//.test(url)) return false;
  try {
    const r = await unresolvedCount(deps, env);
    if (!r.n) return false;
    await limit(deps, env, 'alert|unresolved', 1, 3600);
    const content = 'D2 Command Center (' + String(env.ENVIRONMENT || '?').slice(0, 12) + '): ' + r.n + ' change(s) in the game were never finished by the server. ' +
      'That account is paused. Check the console, Write control.';
    const res = await deps.fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ content, allowed_mentions: { parse: [] } }), signal: AbortSignal.timeout(5000) });
    return res.status >= 200 && res.status < 300;
  } catch { return false; }
}
