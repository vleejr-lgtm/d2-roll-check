/* Account scoped, revisioned sync. The owner always comes from the session.

   Ordering: each account has a change number (seq). Every applied change takes the next one. A client pulls what is
   above its cursor. No device clock decides anything.

   Concurrency: a push reads a consistent snapshot, plans, then writes in one batch (one SQLite transaction) whose
   first statement fails unless the account's version is still the one that was read. Otherwise it plans again.

   Deleted records can't come back:
     1. A deletion keeps its row (no body). Nothing ever turns it back into a live record.
     2. When deletion records are purged (retention, if configured), a hash of each id stays in `retired` until the
        account's data is deleted: that id can never be created again, whatever a client sends.
     3. Purging raises `floor`. A device whose cursor is below it has not seen those deletions: its push is refused
        until it reads everything again, and its full read shows what is gone.
     4. Deleting the account's data removes the account row; the next one has a new random `epoch`. Requests carrying
        another epoch are refused. */
import { HttpError, json, headers, readJson, onlyKeys, randomToken, sha256, isOpId } from './util.js';
import { requireOwner } from './account.js';
import { limit } from './limits.js';
import { audit } from './audit.js';
import { KINDS, checkBody } from './kinds.js';

export const MAX_OPS = 50, MAX_PUSH = 512 * 1024, PAGE = 50;
const idHash = (kind, id) => sha256('d2rc.retired|' + kind + '|' + id);
const marks = (n, from) => Array.from({ length: n }, (_, i) => '?' + (i + from)).join(',');

export async function ownerRow(deps, env, s){
  const get = () => env.DB.prepare('SELECT * FROM sync_owners WHERE owner = ?1').bind(s.owner).first();
  let o = await get();
  if (!o){
    await deps.hook('owner-row', { owner: s.owner });
    // only while this session still exists: a request already under way when the account was deleted leaves no row behind
    await env.DB.prepare('INSERT INTO sync_owners (owner, bnet_id, epoch, seq, floor, ver, created_at) SELECT ?1, ?2, ?3, 0, 0, 0, ?4 WHERE EXISTS (SELECT 1 FROM sessions WHERE id_hash = ?5) ON CONFLICT DO NOTHING')
      .bind(s.owner, s.bnet_id, randomToken(16), deps.now(), s.id_hash).run();
    o = await get();
    if (!o) throw new HttpError(401, 'signin_required');
  }
  return o;
}
export async function state(deps, env, s){
  if (!s.owner) throw new HttpError(409, 'account_not_selected');
  const o = await ownerRow(deps, env, s);
  return json({ owner: s.owner, epoch: o.epoch, head: o.seq, floor: o.floor });
}

// records as JSON text, the stored body spliced in unparsed
const recordJson = r => '{"kind":' + JSON.stringify(r.kind) + ',"id":' + JSON.stringify(r.id) + ',"rev":' + r.rev + ',"seq":' + r.seq +
  ',"deleted":' + (r.deleted ? 'true' : 'false') + ',"body":' + (r.body == null ? 'null' : r.body) + '}';
async function page(env, owner, cursor){
  // head and rows from one transaction: a change made between them can't be skipped by a cursor
  const [o, rows] = await env.DB.batch([
    env.DB.prepare('SELECT epoch, seq, floor FROM sync_owners WHERE owner = ?1').bind(owner),
    env.DB.prepare('SELECT kind, id, rev, seq, deleted, body FROM records WHERE owner = ?1 AND seq > ?2 ORDER BY seq LIMIT ?3').bind(owner, cursor, PAGE + 1)]);
  const head = o.results[0] || null, list = rows.results.slice(0, PAGE), more = rows.results.length > PAGE;
  return { head, list, more, next: more ? list[list.length - 1].seq : head ? head.seq : 0 };
}
const answer = (fields, list) => new Response(JSON.stringify(fields).slice(0, -1) + ',"records":[' + list.map(recordJson).join(',') + ']}',
  { status: 200, headers: headers({ 'Content-Type': 'application/json' }) });

/* ?epoch&cursor&base: base is the floor this pull sequence started from (a full read pages through numbers below it). */
export async function pull(deps, env, s, url){
  if (!s.owner) throw new HttpError(409, 'account_not_selected');
  requireOwner(s, url.searchParams.get('owner') || '');
  await limit(deps, env, 'pull|' + s.sid, 240, 60);
  const num = k => { const v = url.searchParams.get(k) || '0'; if (!/^\d{1,15}$/.test(v)) throw new HttpError(400, 'bad_' + k); return +v; };
  const cursor = num('cursor'), base = num('base');
  await ownerRow(deps, env, s);
  const p = await page(env, s.owner, cursor);
  if (!p.head || url.searchParams.get('epoch') !== p.head.epoch) throw new HttpError(409, 'epoch_changed');
  if (cursor > p.head.seq || (cursor > 0 && cursor < p.head.floor && base !== p.head.floor)) throw new HttpError(409, 'resync_required', { floor: p.head.floor });
  return answer({ owner: s.owner, epoch: p.head.epoch, head: p.head.seq, floor: p.head.floor, cursor: p.next, more: p.more }, p.list);
}
export async function exportPage(env, owner, cursor, head){
  const p = await page(env, owner, cursor);
  return answer(Object.assign({}, head, { epoch: p.head ? p.head.epoch : null, cursor: p.next, more: p.more }), p.list);
}

function parseOps(b){
  if (!Array.isArray(b.ops) || !b.ops.length || b.ops.length > MAX_OPS) throw new HttpError(400, 'bad_ops');
  const seen = new Set(), opIds = new Set();
  return b.ops.map(x => {
    if (!x || typeof x !== 'object' || Array.isArray(x)) throw new HttpError(400, 'bad_op');
    onlyKeys(x, ['opId', 'kind', 'id', 'baseRev', 'deleted', 'body']);
    if (!isOpId(x.opId) || opIds.has(x.opId)) throw new HttpError(400, 'bad_opId');
    if (!Object.prototype.hasOwnProperty.call(KINDS, x.kind)) throw new HttpError(400, 'bad_kind');
    if (typeof x.id !== 'string' || !KINDS[x.kind].id.test(x.id)) throw new HttpError(400, 'bad_id');
    if (!Number.isInteger(x.baseRev) || x.baseRev < 0) throw new HttpError(400, 'bad_baseRev');
    if (typeof x.deleted !== 'boolean') throw new HttpError(400, 'bad_deleted');
    const key = x.kind + '|' + x.id;
    if (seen.has(key)) throw new HttpError(400, 'duplicate_record');
    seen.add(key); opIds.add(x.opId);
    return { opId: x.opId, kind: x.kind, id: x.id, baseRev: x.baseRev, deleted: x.deleted, body: x.deleted ? null : x.body, key };
  });
}

export async function push(deps, env, s, req){
  // bounded before the body (up to 512 KB) is read and hashed (L3): a flood of oversized pushes is refused by the
  // counter at the same cost as a tiny one, instead of paying the read each time past the limit
  await limit(deps, env, 'push|' + s.sid, 60, 60);
  const b = await readJson(req, MAX_PUSH);
  onlyKeys(b, ['owner', 'epoch', 'cursor', 'ops']);
  requireOwner(s, b.owner);
  if (!Number.isInteger(b.cursor) || b.cursor < 0 || typeof b.epoch !== 'string') throw new HttpError(400, 'bad_request');
  const ops = parseOps(b);
  const db = env.DB, owner = s.owner;
  for (const x of ops){
    x.hash = await sha256(JSON.stringify([x.kind, x.id, x.baseRev, x.deleted, x.body]));
    x.retiredHash = await idHash(x.kind, x.id);
    if (!x.deleted){ const c = checkBody(x.kind, x.id, x.body, owner); x.error = c.error || null; x.text = c.text; }
  }
  await ownerRow(deps, env, s);
  for (let attempt = 0; attempt < 4; attempt++){
    const n = ops.length;
    /* Every statement here is found through an index that begins with the owner, so other accounts never make it dearer
       (tests/cloud/cost_tests.mjs). Two things that look right and are not: `id IN (...)` without the kind reads all records of
       the account, and `deleted = 0` without the + reads the live records of every account through records_deleted.
       One lookup for each kind: owner, kind and 50 ids stay under D1's 100 bound values. The quota is counted only for kinds
       that something new is added to: it reads every record of that kind. */
    const kinds = [...new Set(ops.map(x => x.kind))], adding = [...new Set(ops.filter(x => !x.deleted && x.baseRev === 0).map(x => x.kind))];
    const answers = await db.batch([
      db.prepare('SELECT * FROM sync_owners WHERE owner = ?1').bind(owner),
      db.prepare('SELECT id_hash FROM retired WHERE owner = ?1 AND id_hash IN (' + marks(n, 2) + ')').bind(owner, ...ops.map(x => x.retiredHash)),
      db.prepare('SELECT op_id, op_hash, rev, seq FROM sync_ops WHERE owner = ?1 AND op_id IN (' + marks(n, 2) + ')').bind(owner, ...ops.map(x => x.opId)),
      ...kinds.map(k => { const ids = ops.filter(x => x.kind === k).map(x => x.id);
        return db.prepare('SELECT kind, id, rev, seq, deleted, body FROM records WHERE owner = ?1 AND kind = ?2 AND id IN (' + marks(ids.length, 3) + ')').bind(owner, k, ...ids); }),
      ...adding.map(k => db.prepare('SELECT COUNT(*) AS n FROM records WHERE owner = ?1 AND kind = ?2 AND +deleted = 0').bind(owner, k))]);
    const [o, ret, done] = answers, recs = answers.slice(3, 3 + kinds.length).flatMap(r => r.results);
    const head = o.results[0];
    if (!head || head.epoch !== b.epoch) throw new HttpError(409, 'epoch_changed');
    if (b.cursor < head.floor || b.cursor > head.seq) throw new HttpError(409, 'resync_required', { floor: head.floor });
    const current = new Map(recs.map(r => [r.kind + '|' + r.id, r]));
    const retired = new Set(ret.results.map(r => r.id_hash)), applied = new Map(done.results.map(r => [r.op_id, r]));
    const live = Object.fromEntries(adding.map((k, i) => [k, answers[3 + kinds.length + i].results[0].n]));
    let seq = head.seq; const writes = [], results = [];
    for (const x of ops){
      const was = applied.get(x.opId), cur = current.get(x.key);
      const res = (status, extra) => results.push(Object.assign({ opId: x.opId, kind: x.kind, id: x.id, status }, extra));
      if (was){ if (was.op_hash === x.hash) res('ok', { rev: was.rev, seq: was.seq, repeated: true }); else res('invalid', { reason: 'op_id_reused' }); continue; }
      if (retired.has(x.retiredHash)){ if (x.deleted) res('ok', { gone: true }); else res('gone', { reason: 'deleted' }); continue; }
      if (cur && cur.deleted){ if (x.deleted) res('ok', { rev: cur.rev, seq: cur.seq }); else res('conflict', { reason: 'deleted', server: { rev: cur.rev, deleted: true, body: null } }); continue; }
      if (x.error){ res('invalid', { reason: x.error }); continue; }
      if (!cur){
        if (x.baseRev !== 0){ res('gone', { reason: 'missing' }); continue; }
        if (x.deleted){ res('ok', { absent: true }); continue; }
        if ((live[x.kind] || 0) >= KINDS[x.kind].count){ res('invalid', { reason: 'quota' }); continue; }
        live[x.kind] = (live[x.kind] || 0) + 1;
      } else if (x.baseRev !== cur.rev){
        res('conflict', { reason: 'changed', server: { rev: cur.rev, deleted: false, body: JSON.parse(cur.body) } }); continue;
      }
      const rev = cur ? cur.rev + 1 : 1, now = deps.now(); seq++;
      writes.push(db.prepare(
        'INSERT INTO records (owner, kind, id, rev, seq, deleted, body, updated_at, deleted_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9) ' +
        'ON CONFLICT (owner, kind, id) DO UPDATE SET rev = excluded.rev, seq = excluded.seq, deleted = excluded.deleted, body = excluded.body, updated_at = excluded.updated_at, deleted_at = excluded.deleted_at')
        .bind(owner, x.kind, x.id, rev, seq, x.deleted ? 1 : 0, x.deleted ? null : x.text, now, x.deleted ? now : null));
      writes.push(db.prepare('INSERT INTO sync_ops (owner, op_id, op_hash, rev, seq, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)').bind(owner, x.opId, x.hash, rev, seq, now));
      res('ok', { rev, seq });
    }
    if (writes.length){
      await deps.hook('push-write', { owner });
      try {
        await db.batch([
          db.prepare('INSERT INTO sync_guard (ok) SELECT CASE WHEN EXISTS (SELECT 1 FROM sync_owners WHERE owner = ?1 AND epoch = ?2 AND ver = ?3) THEN 1 END').bind(owner, head.epoch, head.ver),
          ...writes,
          db.prepare('UPDATE sync_owners SET seq = ?1, ver = ver + 1 WHERE owner = ?2').bind(seq, owner),
          db.prepare('DELETE FROM sync_guard')]);
      } catch (e){
        if (/NOT NULL constraint failed: sync_guard|UNIQUE constraint failed: sync_ops/i.test(e.message || '')) continue;   // someone else wrote first: plan again
        await audit(deps, env, 'sync_push', s.bnet_id, 'storage_error');
        throw new HttpError(503, 'storage_unavailable', { retryAfter: 30 });
      }
    }
    return json({ owner, epoch: head.epoch, head: seq, floor: head.floor, results });
  }
  throw new HttpError(503, 'busy', { retryAfter: 2 });
}

/* Retention (only when TOMBSTONE_DAYS is set; unset keeps every deletion record): retire the ids, remove the rows and
   raise the floor, all in one guarded transaction per account. Returns how many were purged and whether any are
   left (more than one run handles, or an account that could not be purged). */
export async function purgeDeletions(deps, env, days, maxOwners = 10){   // 3 queries per account, 50 per run
  const db = env.DB, cut = deps.now() - days * 864e5;
  const owners = await db.prepare('SELECT DISTINCT owner FROM records WHERE deleted = 1 AND deleted_at < ?1 LIMIT ?2').bind(cut, maxOwners).all();
  let purged = 0, broken = null;
  for (const { owner } of owners.results){
    const head = await db.prepare('SELECT ver, floor FROM sync_owners WHERE owner = ?1').bind(owner).first();
    if (!head) continue;
    // the + again: this account in the order of its changes, never the old deletions of everybody. At worst it reads the account's
    // own records once, for at most ten accounts a day
    const rows = (await db.prepare('SELECT kind, id, seq FROM records WHERE owner = ?1 AND +deleted = 1 AND deleted_at < ?2 ORDER BY seq LIMIT 40').bind(owner, cut).all()).results;
    if (!rows.length) continue;
    const stmts = [db.prepare('INSERT INTO sync_guard (ok) SELECT CASE WHEN EXISTS (SELECT 1 FROM sync_owners WHERE owner = ?1 AND ver = ?2) THEN 1 END').bind(owner, head.ver)];
    for (const r of rows){
      stmts.push(db.prepare('INSERT INTO retired (owner, id_hash) VALUES (?1, ?2) ON CONFLICT DO NOTHING').bind(owner, await idHash(r.kind, r.id)));
      stmts.push(db.prepare('DELETE FROM records WHERE owner = ?1 AND kind = ?2 AND id = ?3 AND deleted = 1').bind(owner, r.kind, r.id));
    }
    stmts.push(db.prepare('UPDATE sync_owners SET floor = ?1, ver = ver + 1 WHERE owner = ?2').bind(Math.max(head.floor, rows[rows.length - 1].seq), owner));
    stmts.push(db.prepare('DELETE FROM sync_guard'));
    try { await db.batch(stmts); purged += rows.length; } catch (e){ if (!/NOT NULL constraint failed: sync_guard/i.test(e && e.message || '')) broken = e; }   // the guard: changed meanwhile, next run
  }
  if (broken) throw broken;   // after the other accounts had their turn
  const left = await db.prepare('SELECT 1 AS n FROM records WHERE deleted = 1 AND deleted_at < ?1 LIMIT 1').bind(cut).first();
  return { purged, left: !!left };
}
