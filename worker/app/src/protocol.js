/* How many sync requests still come from browser code that does not know today's sync rules (a tab that was never reloaded).
   Measurement only: nothing is refused, delayed or answered differently because of it.

   The page sends one fixed digit with its sync requests, the same for everybody: the number of the rules in cloud/cloudsync.js, not a
   build and not a browser. Stored are at most two numbers for each UTC day: requests without it ("old") and with it ("current"). They
   count requests, never people, devices or tabs: one open tab makes many. No account, session, address or time is kept with them.

   Bounded: counting stops at 200 old and 20 current requests a day, for everybody together. "Current" only shows that there was
   traffic at all, so that no "old" on a quiet day is not taken for good news. An isolate that has seen the end stops asking.
   The numbers go into the security log with the daily cleanup and leave with it (AUDIT_DAYS, 90 days). */
import { limitStatement } from './limits.js';

export const RULES = 2, CAP = { old: 200, current: 20 };
const PURPOSE = { old: 'protoold', current: 'protonew' }, DAY = 864e5;
export const kindOf = req => { const v = req.headers.get('X-D2RC-Sync') || ''; return /^\d{1,2}$/.test(v) && +v >= RULES ? 'current' : 'old'; };

// one for each app: what this isolate knows about today
export function protocolCounter(){
  let full = { day: -1 };
  return function count(deps, env, ctx, req){
    try {
      const kind = kindOf(req), now = deps.now(), day = Math.floor(now / DAY);
      if (full.day !== day) full = { day };
      const today = full; if (today[kind]) return;
      const p = (async () => {
        const L = await limitStatement(env, PURPOSE[kind] + '|all', CAP[kind], 86400, now), row = (await L.stmt.all()).results[0];
        if (!row || row.count >= CAP[kind]) today[kind] = true;
      })().catch(() => {});   // a number that cannot be written is lost; the request never notices
      if (ctx && ctx.waitUntil) ctx.waitUntil(p);
    } catch { /* never in the way of sync */ }
  };
}

/* The daily cleanup: the numbers of days that are over become log entries, in one transaction with their removal, so a cleanup that
   runs twice or breaks off neither loses nor doubles one. No entry "old" on a day with an entry "current" means that none was RECORDED, not that
   none came: a write can fail, a database restore removes counters, and one signed in player alone can raise the number (never lower it).
   So one quiet day decides nothing, and days with a restore do not count. An isolate that still counts a day after its cleanup makes a
   second entry for that day: add them up. */
const MINE = "key >= 'protonew|' AND key < 'protoold}'";
export const NOT_MINE = "NOT (" + MINE + ")";
export const logProtocol = (db, now) => db.batch([
  db.prepare("INSERT INTO events (at, type, actor, outcome) SELECT expires_at - 1, 'sync_requests', '-', CASE WHEN key >= 'protoold|' THEN 'old ' || CASE WHEN count >= " + CAP.old + " THEN '" + CAP.old + " or more' ELSE count END " +
    "ELSE 'current ' || CASE WHEN count >= " + CAP.current + " THEN '" + CAP.current + " or more' ELSE count END END FROM limits WHERE " + MINE + ' AND expires_at <= ?1').bind(now),
  db.prepare('DELETE FROM limits WHERE ' + MINE + ' AND expires_at <= ?1').bind(now)]);
