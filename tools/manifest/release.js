#!/usr/bin/env node
/* Slim plug data releases (05K): build, validate, publish to a folder, roll back, clean up. Contract:
   docs/data-artifact-contract.md; the reader is gamedata.js. Node 20+, no dependencies, no network, no credentials.

   LOCAL ONLY. Nothing runs this in CI or deploys its output. Publishing Bungie definition content from this project's
   own site is a redistribution question the owner has not decided (docs/manifest-edge-architecture.md).

   node tools/manifest/release.js build    --items <DestinyInventoryItemDefinition.json> --manifest <version> --out <folder>
   node tools/manifest/release.js rollback --out <folder>
   node tools/manifest/release.js verify   --out <folder> */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto'), zlib = require('zlib');
const GameData = require('../../gamedata.js');
const ModRules = require('../../modrules.js');

const FORMAT = GameData.DATA_FORMAT, SCHEMA = GameData.DATA_SCHEMA;
// fields of a plug definition no code in this repository reads (audited Dec 4 2026). Everything else is kept verbatim,
// so a field a later feature needs is there unless it is named here.
const DROP = ['translationBlock', 'action', 'quality', 'preview', 'backgroundColor', 'iconWatermarkShelved', 'iconWatermarkFeatured', 'displaySource',
  'uiItemDisplayStyle', 'tooltipStyle', 'secondaryIcon', 'acquireRewardSiteHash', 'acquireUnlockHash', 'allowActions',
  'doesPostmasterPullHaveSideEffects', 'nonTransferrable', 'equippable', 'specialItemType', 'talentGrid'];
const GROUP = { cosmetic: 'plugs-cosmetic', weapon: 'plugs-weapon', subclass: 'plugs-subclass', tuning: 'plugs-armor', masterwork: 'plugs-armor',
  artifice: 'plugs-armor', general: 'plugs-armor', slot: 'plugs-armor', activity: 'plugs-armor', stats: 'plugs-armor', intrinsic: 'plugs-armor' };

const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const plain = o => !!o && typeof o === 'object' && !Array.isArray(o);
// the same input always gives the same bytes: object keys sorted, arrays kept in order
function stable(v){
  if (Array.isArray(v)) return '[' + v.map(stable).join(',') + ']';
  if (plain(v)) return '{' + Object.keys(v).sort().map(k => JSON.stringify(k) + ':' + stable(v[k])).join(',') + '}';
  return JSON.stringify(v);
}
function slim(def){ const out = {}; for (const k of Object.keys(def)) if (!DROP.includes(k)) out[k] = def[k]; return out; }

/* items: the parsed DestinyInventoryItemDefinition table -> { release, files: Map(file -> Buffer) } */
function build(items, meta){
  if (!plain(items)) throw new Error('The item table is not an object');
  if (!meta || !meta.manifest) throw new Error('The manifest version is required');
  const groups = new Map(), index = {};
  for (const h of Object.keys(items)){
    const d = items[h];
    if (!plain(d) || !plain(d.plug)) continue;
    if (!/^\d{1,10}$/.test(h) || +h > 0xffffffff || (d.hash != null && String(d.hash) !== h)) throw new Error('Item key ' + h + ' is not its definition hash');
    const g = GROUP[ModRules.plugKind(d.plug.plugCategoryIdentifier)] || 'plugs-other';
    if (!groups.has(g)) groups.set(g, {});
    groups.get(g)[h] = slim(d); index[h] = g;
  }
  if (!Object.keys(index).length) throw new Error('No plug definitions in this table');
  const files = new Map(), chunks = [];
  // entries of a chunk are written category by category: like definitions sit together and compress far better
  const cat = d => String((d.plug || {}).plugCategoryIdentifier || '');
  const entries = obj => '{' + Object.keys(obj).sort((a, b) => cat(obj[a]).localeCompare(cat(obj[b]), 'en') || (obj[a].index || 0) - (obj[b].index || 0) || a - b)
    .map(k => JSON.stringify(k) + ':' + stable(obj[k])).join(',') + '}';
  const add = (name, obj, text) => {
    const buf = Buffer.from(text || stable(obj), 'utf8'), digest = sha(buf), file = name + '.' + digest.slice(0, 16) + '.json';
    files.set(file, buf);
    chunks.push({ name, file, sha256: digest, bytes: buf.length, gzipBytes: zlib.gzipSync(buf, { level: 9 }).length, count: Object.keys(obj).length });
  };
  add('index', index);
  for (const g of [...groups.keys()].sort()) add(g, groups.get(g), entries(groups.get(g)));
  const body = { format: FORMAT, schema: SCHEMA, manifest: String(meta.manifest), locale: meta.locale || 'en',
    source: 'DestinyInventoryItemDefinition (Bungie, plug items only)', dropped: DROP, plugs: Object.keys(index).length, chunks };
  // the id is the content: same bytes, same id; any change, a new one
  const release = Object.assign({ build: sha(stable(body)).slice(0, 16) }, body);
  return { release, files };
}

const releaseDir = (out, id) => path.join(out, 'releases', id);
const pointerPath = out => path.join(out, 'current.json');
function readPointer(out){ try { return JSON.parse(fs.readFileSync(pointerPath(out), 'utf8')); } catch (e){ if (e.code === 'ENOENT') return null; throw e; } }

// read a release back from disk and check every byte it names; throws with the reason
function verify(out, id){
  if (!/^[0-9a-f]{16}$/.test(id)) throw new Error('Bad build id');
  const dir = releaseDir(out, id), rel = JSON.parse(fs.readFileSync(path.join(dir, 'release.json'), 'utf8'));
  const { build: named, ...body } = rel;
  if (named !== id || sha(stable(body)).slice(0, 16) !== id) throw new Error('release.json does not match its build id');
  if (rel.format !== FORMAT || rel.schema !== SCHEMA || !Array.isArray(rel.chunks) || !rel.chunks.length) throw new Error('release.json is not a release');
  const seen = new Map();
  let index = null;
  for (const c of rel.chunks){
    if (path.basename(c.file) !== c.file) throw new Error('Bad chunk file name');
    const buf = fs.readFileSync(path.join(dir, c.file));
    if (buf.length !== c.bytes) throw new Error(c.file + ': wrong length');
    if (sha(buf) !== c.sha256) throw new Error(c.file + ': checksum mismatch');
    const obj = JSON.parse(buf.toString('utf8'));
    if (Object.keys(obj).length !== c.count) throw new Error(c.file + ': wrong entry count');
    if (c.name === 'index') index = obj; else for (const h in obj) seen.set(h, c.name);
  }
  if (!index || Object.keys(index).length !== rel.plugs || seen.size !== rel.plugs) throw new Error('The index does not cover the chunks');
  for (const h in index) if (seen.get(h) !== index[h]) throw new Error('Index points ' + h + ' at the wrong chunk');
  return rel;
}

// written under another name first, then renamed: a reader sees the old file or the new one, never half of one
function writeAtomic(file, buf){
  const tmp = file + '.tmp-' + process.pid + '-' + crypto.randomBytes(4).toString('hex');
  fs.writeFileSync(tmp, buf);
  fs.renameSync(tmp, file);
}
// one publisher at a time; a leftover lock is left for a person to look at, never removed by itself
function withLock(out, fn){
  fs.mkdirSync(out, { recursive: true });
  const lock = path.join(out, 'publish.lock');
  let fd;
  try { fd = fs.openSync(lock, 'wx'); } catch { throw new Error('Another publish holds ' + lock); }
  try { return fn(); }
  finally { fs.closeSync(fd); fs.unlinkSync(lock); }
}

/* candidate from build(). opts.expected: the build id the caller saw as current before building (null for none); a
   pointer that moved since then refuses the publish, so an older job can't replace a newer one. */
function publish(out, candidate, opts){
  const o = opts || {};
  return withLock(out, () => {
    const cur = readPointer(out), curId = cur ? cur.build : null;
    if (o.expected !== undefined && o.expected !== curId) throw new Error('The current release changed while this one was built; nothing published');
    const rel = candidate.release;
    if (cur && cur.build === rel.build) return { published: false, reason: 'unchanged', pointer: cur };
    if (cur && !o.allowShrink){
      const before = verifyQuiet(out, cur.build);
      if (before && rel.plugs < before.plugs * 0.9) throw new Error('The candidate has ' + rel.plugs + ' plugs, the current release ' + before.plugs + '; nothing published');
    }
    const dir = releaseDir(out, rel.build);
    fs.mkdirSync(dir, { recursive: true });
    for (const [file, buf] of candidate.files){
      const p = path.join(dir, file);
      // a published name is never given different bytes
      if (fs.existsSync(p)){ if (sha(fs.readFileSync(p)) !== sha(buf)) throw new Error(file + ' exists with other content'); continue; }
      writeAtomic(p, buf);
    }
    writeAtomic(path.join(dir, 'release.json'), Buffer.from(stable(rel), 'utf8'));
    verify(out, rel.build);                                   // everything readable and exact before anyone is pointed at it
    const pointer = point(out, rel, curId, o.now);
    cleanup(out, pointer);
    return { published: true, pointer };
  });
}
const verifyQuiet = (out, id) => { try { return verify(out, id); } catch { return null; } };
function point(out, rel, previous, now){
  const pointer = { format: FORMAT, schema: SCHEMA, build: rel.build, previous: previous || null, manifest: rel.manifest, locale: rel.locale,
    publishedAt: (now || new Date()).toISOString() };
  writeAtomic(pointerPath(out), Buffer.from(JSON.stringify(pointer), 'utf8'));
  return pointer;
}
function rollback(out, opts){
  return withLock(out, () => {
    const cur = readPointer(out);
    if (!cur || !cur.previous) throw new Error('No previous release to go back to');
    const rel = verify(out, cur.previous);
    return point(out, rel, cur.build, opts && opts.now);
  });
}
// keeps the current release and the one before it. A release folder newer than the grace period is left alone, since a
// client that just read the old pointer may still be downloading from it.
function cleanup(out, pointer, opts){
  const o = opts || {}, graceMs = o.graceMs != null ? o.graceMs : 7 * 24 * 3600e3, now = o.now || Date.now();
  const keep = new Set([pointer.build, pointer.previous]), root = path.join(out, 'releases'), removed = [];
  for (const id of fs.existsSync(root) ? fs.readdirSync(root) : []){
    if (!/^[0-9a-f]{16}$/.test(id) || keep.has(id)) continue;
    if (now - fs.statSync(path.join(root, id)).mtimeMs < graceMs) continue;
    fs.rmSync(path.join(root, id), { recursive: true, force: true }); removed.push(id);
  }
  return removed;
}

module.exports = { build, publish, rollback, verify, cleanup, readPointer, stable, slim, DROP };

if (require.main === module){
  const cmd = process.argv[2], arg = n => { const i = process.argv.indexOf('--' + n); return i > 0 ? process.argv[i + 1] : undefined; };
  const out = arg('out');
  try {
    if (!out) throw new Error('--out <folder> is required');
    if (cmd === 'build'){
      const before = readPointer(out);
      const c = build(JSON.parse(fs.readFileSync(arg('items'), 'utf8')), { manifest: arg('manifest') });
      const r = publish(out, c, { expected: before ? before.build : null });
      console.log(JSON.stringify({ published: r.published, build: c.release.build, plugs: c.release.plugs,
        chunks: c.release.chunks.map(x => ({ name: x.name, count: x.count, bytes: x.bytes, gzipBytes: x.gzipBytes })) }, null, 2));
    } else if (cmd === 'rollback') console.log(JSON.stringify(rollback(out)));
    else if (cmd === 'verify'){ const p = readPointer(out); if (!p) throw new Error('Nothing published here'); verify(out, p.build); console.log('ok ' + p.build); }
    else throw new Error('Use build, rollback or verify');
  } catch (e){ console.error(e.message); process.exit(1); }
}
