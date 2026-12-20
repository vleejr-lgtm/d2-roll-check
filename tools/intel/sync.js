#!/usr/bin/env node
/* Roll intelligence sync. Runs in GitHub Actions every six hours (.github/workflows/roll-intelligence-sync.yml).
   No dependencies: Node 20+ (global fetch). It reuses the app's own code, so the published data and the browser agree:
     - the wishlist parser from index.html (same slice the engine tests use)
     - rollengine.js (dedupe by curator, perk pool validation, best rolls per activity, mechanics estimates)

   Steps: read the source registry (intel/sources.json) and the last state (intel-data branch) → Bungie manifest
   (only when its version changed) → each wishlist with ETag / If-Modified-Since, retries with backoff, schema and
   size checks, last good copy kept on any failure → rebuild picks per weapon, validated against the manifest perk
   pools, only for weapons whose inputs changed → engine estimates for weapons no curator rated → diff against the
   last published data (new weapons, changed picks, why) → sandbox watch (perk text changes, patch note links, all
   flagged for a human) → publish a versioned snapshot only when the validated data changed.

   CLI: node tools/intel/sync.js --data <intel-data checkout> --cache <dir> [--force] [--dry-run]
                                 [--rollback <version>] [--unpin]
   Env: BUNGIE_AUTOMATION_API_KEY (manifest and news; a separate Bungie application from the production
        browser key pages.yml writes into config.js -- never a fallback to it), GITHUB_OUTPUT (optional,
        for the workflow). */
'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto'), vm = require('vm');
const ROOT = path.join(__dirname, '..', '..');
const SCHEMA = 1, KEEP_SNAPSHOTS = 20, KEEP_HISTORY = 60, KEEP_CHANGES = 300;
const SCHEDULE = '17 */6 * * *', EVERY_H = 6;

/* ---------- small helpers ---------- */
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
// a source is used only when it is enabled, its licence is confirmed and it doesn't wait for a permission
const isUsable = src => !!(src && src.enabled && src.license && src.license.ok === true && src.authorization !== 'permission-required');
const short = s => sha(typeof s === 'string' ? s : JSON.stringify(s)).slice(0, 12);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, o, pretty) => { fs.mkdirSync(path.dirname(f), { recursive: true }); const t = JSON.stringify(o, null, pretty ? 1 : 0); fs.writeFileSync(f + '.tmp', t); fs.renameSync(f + '.tmp', f); return t; };
const nowIso = () => new Date().toISOString();

/* ---------- the app's parser and engine, loaded the same way the tests do ---------- */
function loadEngine(){
  const ctx = { console, addEventListener: () => {}, localStorage: { getItem: () => null }, sessionStorage: { getItem: () => null, setItem: () => {} } };
  ctx.window = ctx; vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'rating.js'), 'utf8'), ctx);
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'rollengine.js'), 'utf8'), ctx);
  const idx = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const a = idx.indexOf('const WILDCARD'), b = idx.indexOf('/* ===================== APP');
  if (a < 0 || b < a) throw new Error('could not find the wishlist parser in index.html');
  vm.runInContext(idx.slice(a, b) + '\nthis.parseWishlist = parseWishlist;', ctx);
  return { E: ctx.RollEngine, parseWishlist: ctx.parseWishlist };
}

/* ---------- HTTP with retries and exponential backoff ---------- */
// Retries network errors, 429 and 5xx (1 s, 2 s, 4 s, plus jitter). 304 and other 4xx answers come straight back.
async function fetchRetry(url, init, opt){
  opt = Object.assign({ tries: 4, base: 1000, fetch: globalThis.fetch, log: () => {} }, opt || {});
  let last;
  for (let i = 0; i < opt.tries; i++){
    try {
      const r = await opt.fetch(url, init);
      if (r.status === 429 || r.status >= 500){ last = new Error('HTTP ' + r.status); }
      else return { status: r.status, ok: r.ok, headers: r.headers, text: r.status === 304 ? '' : await r.text(), tries: i + 1 };
    } catch (e){ last = e; }
    if (i < opt.tries - 1){ const wait = opt.base * 2 ** i + Math.floor(Math.random() * opt.base / 4); opt.log('  retry ' + (i + 1) + ' in ' + wait + ' ms: ' + last.message); await sleep(wait); }
  }
  throw new Error((last && last.message || 'request failed') + ' after ' + opt.tries + ' tries');
}
const hdr = (r, k) => (r.headers && (typeof r.headers.get === 'function' ? r.headers.get(k) : r.headers[k])) || '';

/* ---------- the automation key is attached only to exactly this origin, with redirects never followed ----------
   intel/sources.json's own URLs are PR-editable (a pull request can change what a wishlist source points at),
   so the key-bearing host check lives here in code, never only in configuration. redirect: 'manual' means a
   3xx answer is returned as-is rather than followed -- fetch (and Node's own undici-based implementation) does
   not reliably strip a custom header like X-API-Key on a cross-origin redirect hop, so a redirect response is
   always treated as a failure (opt.fetch's default retry logic sees a non-200/304 it doesn't recognize and
   fails the attempt) rather than silently forwarding the key to whatever host the redirect names. */
const BUNGIE_ORIGIN = 'https://www.bungie.net/';
async function fetchBungieKeyed(url, key, opt){
  if (!url.startsWith(BUNGIE_ORIGIN)) throw new Error('refused: automation key only attaches to ' + BUNGIE_ORIGIN + ', not ' + url);
  return fetchRetry(url, { headers: { 'X-API-Key': key }, redirect: 'manual' }, opt);
}

/* ---------- Bungie manifest → compact index ---------- */
const CAT_PERKS = 4241085061, CAT_INTRINSIC = 3956125808;
function buildIndex(items, plugSets, E){
  const weapons = {}, plugs = {};
  const plugInfo = h => { const d = items[h]; return d ? { n: (d.displayProperties || {}).name || '', t: d.itemTypeDisplayName || '' } : null; };
  for (const [hs, d] of Object.entries(items)){
    if (d.plug && d.displayProperties && d.displayProperties.name){
      const p = { n: d.displayProperties.name, t: d.itemTypeDisplayName || '' };
      if (/trait|intrinsic|origin/i.test(p.t)) p.d = short(d.displayProperties.description || '');
      plugs[hs] = p;
    }
  }
  for (const [hs, d] of Object.entries(items)){
    if (d.itemType !== 3 || d.redacted || !d.sockets || !d.inventory) continue;
    const tier = d.inventory.tierType; if (tier !== 5 && tier !== 6) continue;
    const name = (d.displayProperties || {}).name; if (!name) continue;
    const entries = d.sockets.socketEntries || [], cats = d.sockets.socketCategories || [];
    const idxOf = c => ((cats.find(x => x.socketCategoryHash === c) || {}).socketIndexes) || [];
    const intr = entries[idxOf(CAT_INTRINSIC)[0]];
    const frameHash = intr && intr.singleInitialItemHash;
    const cols = {}; let traits = 0;
    for (const i of idxOf(CAT_PERKS)){
      const e = entries[i]; if (!e) continue;
      const ps = e.randomizedPlugSetHash || e.reusablePlugSetHash;
      let hashes = ps && plugSets[ps] ? (plugSets[ps].reusablePlugItems || []).filter(p => p.currentlyCanRoll !== false).map(p => p.plugItemHash) : [];
      if (!hashes.length && e.reusablePlugItems) hashes = e.reusablePlugItems.map(p => p.plugItemHash);
      if (!hashes.length && e.singleInitialItemHash) hashes = [e.singleInitialItemHash];
      hashes = [...new Set(hashes)].filter(h => plugInfo(h));
      const count = {}; for (const h of hashes){ const c = E.colOf(plugInfo(h).t); if (c && 'bmto'.includes(c)) count[c] = (count[c] || 0) + 1; }
      const col = Object.keys(count).sort((a, b) => count[b] - count[a])[0];
      if (!col) continue;
      const key = col === 't' ? (traits < 2 ? 't' + (++traits) : '') : col;
      if (!key || cols[key]) continue;
      cols[key] = hashes.filter(h => E.colOf(plugInfo(h).t) === col);
    }
    weapons[hs] = { n: name, t: d.itemTypeDisplayName || '', tier, f: frameHash ? (plugInfo(frameHash) || {}).n || '' : '', fh: frameHash || 0, cols };
  }
  return { weapons, plugs };
}

async function syncManifest(src, st, o){
  const key = o.env.BUNGIE_AUTOMATION_API_KEY;
  const cacheFile = path.join(o.cache, 'manifest-index.json');
  const cached = readJson(cacheFile, null);
  if (!key){
    if (cached){
      (o.log || (() => {}))('::warning::No BUNGIE_AUTOMATION_API_KEY: using the cached manifest ' + cached.version + ' instead of a live Bungie read');
      // live: false -- this is a cache fallback, never a genuine Bungie confirmation. status is its own distinct
      // value ('cached'), never 'unchanged' (which means "Bungie was asked and confirmed the same version"),
      // so callers (S(), the state.manifest.checked writer below) can tell the two apart and never advance
      // freshness/success timestamps on a fallback that didn't actually check anything live.
      return { ok: true, status: 'cached', live: false, note: 'No BUNGIE_AUTOMATION_API_KEY; using the cached manifest ' + cached.version, index: cached.index, version: cached.version };
    }
    return { ok: false, status: 'failed', note: 'No BUNGIE_AUTOMATION_API_KEY and no cached manifest' };
  }
  const m = await fetchBungieKeyed(src.url, key, o.http);
  if (m.status !== 200) throw new Error('manifest answered HTTP ' + m.status);
  const R = (JSON.parse(m.text) || {}).Response;
  if (!R || !R.version || !R.jsonWorldComponentContentPaths || !R.jsonWorldComponentContentPaths.en) throw new Error('manifest response has no version or content paths');
  if (cached && cached.version === R.version && !o.force) return { ok: true, status: 'unchanged', live: true, index: cached.index, version: R.version };
  const P = R.jsonWorldComponentContentPaths.en;
  // content-path definition downloads are Bungie's own public CDN paths and do not need the automation key
  // (the manifest check above is the only call that actually requires authentication); never attach it here.
  // this content download carries no key (the manifest pointer already resolved it to its real host), so it
  // does not need the redirect: 'manual' discipline fetchBungieKeyed uses -- a real redirect to a CDN is let
  // through normally; the origin check stays, since a PR-editable manifest pointer should never point this
  // download at an unexpected host.
  const get = async t => { if (!P[t]) throw new Error('manifest has no ' + t); const u = 'https://www.bungie.net' + P[t]; if (!u.startsWith(BUNGIE_ORIGIN)) throw new Error('refused: manifest content path is not on ' + BUNGIE_ORIGIN); const r = await fetchRetry(u, {}, o.http); if (r.status !== 200) throw new Error(t + ' answered HTTP ' + r.status); return JSON.parse(r.text); };
  const items = await get('DestinyInventoryItemDefinition'), sets = await get('DestinyPlugSetDefinition');
  const index = buildIndex(items, sets, o.E);
  const n = Object.keys(index.weapons).length;
  const min = (src.expect || {}).minWeapons || 300;
  if (n < min) throw new Error('manifest has only ' + n + ' weapons (expected at least ' + min + ')');
  if (cached && n < Object.keys(cached.index.weapons).length * 0.8) throw new Error('weapon count fell from ' + Object.keys(cached.index.weapons).length + ' to ' + n);
  writeJson(cacheFile, { version: R.version, at: nowIso(), index });
  return { ok: true, status: 'updated', live: true, index, version: R.version };
}

/* ---------- wishlists ---------- */
function checkList(text, src, prev){
  const ex = src.expect || {};
  if (/^\s*<(!doctype|html)/i.test(text)) return 'the download is an HTML page, not a wishlist';
  const lines = (text.match(/^dimwishlist:/gm) || []).length;
  if (lines < (ex.minLines || 1)) return 'only ' + lines + ' wishlist lines (expected at least ' + (ex.minLines || 1) + ')';
  if (text.length < (ex.minBytes || 0)) return 'only ' + text.length + ' bytes (expected at least ' + ex.minBytes + ')';
  if (prev && prev.lines >= 20 && lines < prev.lines * 0.6) return 'lines fell from ' + prev.lines + ' to ' + lines + ' (over 40%), kept the last good copy';
  if (prev && prev.lines >= 1000 && lines > prev.lines * 3) return 'lines jumped from ' + prev.lines + ' to ' + lines + ', kept the last good copy';
  return '';
}
// a download shorter than the size the server announced (only checkable when it was not compressed in transit)
function incomplete(r){
  const len = +hdr(r, 'content-length'), enc = hdr(r, 'content-encoding');
  if (!len || enc || typeof r.text !== 'string') return '';
  const got = Buffer.byteLength(r.text, 'utf8');
  return got < len ? 'incomplete download (' + got + ' of ' + len + ' bytes), kept the last good copy' : '';
}
async function syncList(src, st, o){
  const file = path.join(o.cache, 'src', src.id + '.txt');
  const have = fs.existsSync(file);
  const init = { headers: {} };
  if (have && st.etag && !o.force) init.headers['If-None-Match'] = st.etag;
  if (have && st.lastModified && !o.force) init.headers['If-Modified-Since'] = st.lastModified;
  let r;
  try { r = await fetchRetry(src.url, init, o.http); }
  catch (e){ return { ok: have, status: 'failed', note: e.message + (have ? '; using the last good copy' : ''), text: have ? fs.readFileSync(file, 'utf8') : '' }; }
  if (r.status === 304 && have){
    // self-healing: a cached copy that no longer passes the checks (truncated or corrupted on disk) is dropped and the
    // list is downloaded again without the conditional headers
    const cached = fs.readFileSync(file, 'utf8');
    if (!checkList(cached, src, null)) return { ok: true, status: 'unchanged', text: cached, meta: {} };
    (o.log || (() => {}))('  cached copy of ' + src.id + ' failed validation: downloading it again');
    fs.rmSync(file, { force: true });
    return syncList(src, Object.assign({}, st, { etag: '', lastModified: '' }), o);
  }
  if (r.status !== 200) return { ok: have, status: 'failed', note: 'HTTP ' + r.status + (have ? '; using the last good copy' : ''), text: have ? fs.readFileSync(file, 'utf8') : '' };
  const bad = incomplete(r) || checkList(r.text, src, st.lines ? st : null);
  if (bad) return { ok: have, status: 'rejected', note: bad, text: have ? fs.readFileSync(file, 'utf8') : '' };
  const ver = short(r.text);
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, r.text);
  return { ok: true, status: ver === st.version ? 'unchanged' : 'updated', text: r.text,
    meta: { etag: hdr(r, 'etag'), lastModified: hdr(r, 'last-modified'), version: ver, lines: (r.text.match(/^dimwishlist:/gm) || []).length, bytes: r.text.length } };
}

/* ---------- Bungie news: patch notes to review (never turned into rules) ---------- */
/* Which game an article is about. Bungie publishes more than one game in the same feed, so the shared publisher proves
   nothing: only an article that positively names Destiny goes to review. The title, the address and the summary are
   all read, so a mixed announcement with a neutral title is kept.
     to review    names Destiny (title or address; or the summary when the title names no other game)
     excluded     about Marathon, with no mention of Destiny
     quarantined  could be either: kept apart, never mistaken for a Destiny note */
function classifyNews(a){
  const slug = String(a.link || '').split(/[?#]/)[0].split('/').filter(Boolean).pop() || '';
  const words = s => String(s || '').toLowerCase().replace(/[_-]+/g, ' ');
  const D = /\bdestiny\b|\btwid\b|\bd2\b/, M = /\bmarathon\b/;
  const head = words((a.title || '') + ' ' + slug), body = words(a.description);
  if (D.test(head)) return { status: 'to review', reason: '' };
  if (M.test(head)) return D.test(body) ? { status: 'quarantined', reason: 'Marathon in the title; the summary also names Destiny' } : { status: 'excluded', reason: 'Marathon article' };
  if (D.test(body)) return { status: 'to review', reason: '' };
  if (M.test(body)) return { status: 'excluded', reason: 'Marathon article' };
  return { status: 'quarantined', reason: 'Not identified as a Destiny article' };
}
// one article, however often it is republished: its address, else its id
const newsKey = n => String(n.link || '').toLowerCase().split(/[?#]/)[0].replace(/^https?:\/\/[^/]+/, '') || String(n.id);
/* The review list: new articles are classified; entries nobody has decided on are classified again (an entry that is
   not a Destiny note is marked with its reason, never rewritten or deleted); any other status is left as it is. */
function mergeNews(notes, news, at){
  const out = (notes || []).map(n => Object.assign({}, n)), feed = new Map((news || []).map(n => [newsKey(n), n]));
  for (const n of out){
    if (n.status && n.status !== 'to review' && n.status !== 'quarantined') continue;
    if (n.status === 'to review' && n.checked) continue;   // already identified: not demoted when it leaves the feed
    const f = feed.get(newsKey(n)), c = classifyNews({ title: n.title, link: n.link, description: f && f.description });
    if (n.status === 'quarantined' && c.status === 'quarantined') continue;
    n.status = c.status; n.checked = 1; if (c.reason) n.reason = c.reason; else delete n.reason;
  }
  const have = new Set(out.flatMap(n => [newsKey(n), String(n.id)])), fresh = [];
  for (const n of news || []){
    if (have.has(newsKey(n)) || have.has(String(n.id))) continue;
    have.add(newsKey(n)); have.add(String(n.id));
    const c = classifyNews(n), { description, ...kept } = n;     // Bungie's text is not published, only title and link
    fresh.push(Object.assign({ status: c.status, seen: at, checked: 1 }, c.reason ? { reason: c.reason } : {}, kept));
  }
  const all = [...fresh, ...out], aside = n => n.status === 'excluded' || n.status === 'quarantined';
  // separate caps, so other games' articles can never push Destiny notes off the list
  const first = new Set([...all.filter(n => !aside(n)).slice(0, 40), ...all.filter(aside).slice(0, 40)]);
  return all.filter(n => first.has(n));
}
async function syncNews(src, o){
  const key = o.env.BUNGIE_AUTOMATION_API_KEY;
  if (!key) return { ok: false, status: 'failed', note: 'No BUNGIE_AUTOMATION_API_KEY', items: [] };
  const r = await fetchBungieKeyed(src.url, key, o.http);
  if (r.status !== 200) return { ok: false, status: 'failed', note: 'HTTP ' + r.status, items: [] };
  const R = (JSON.parse(r.text) || {}).Response || {};
  const list = R.NewsArticles || R.newsArticles;
  if (!Array.isArray(list)) return { ok: false, status: 'rejected', note: 'unexpected news format', items: [] };
  const items = list.filter(a => /update|patch|hotfix|sandbox|balanc|weapon|tuning|this week in destiny|\btwid\b/i.test((a.Title || '') + ' ' + (a.Description || '')))
    .map(a => ({ id: String(a.UniqueIdentifier || a.Link || a.Title), title: a.Title || '', link: a.Link ? (/^https?:/.test(a.Link) ? a.Link : 'https://www.bungie.net' + a.Link) : '', at: a.PubDate || '', description: a.Description || '' }));
  return { ok: true, status: 'updated', items, version: short(items.map(i => i.id)) };
}

/* ---------- Clarity (only with permission) ---------- */
async function syncClarity(src, st, o){
  if (!src.license || src.license.ok !== true || src.authorization === 'permission-required') return { ok: true, status: 'skipped', note: 'Not synced: ' + ((src.license || {}).requires || 'no permission recorded') };
  const r = await fetchRetry(src.url, { headers: st.etag ? { 'If-None-Match': st.etag } : {} }, o.http);
  if (r.status === 304) return { ok: true, status: 'unchanged' };
  if (r.status !== 200) return { ok: false, status: 'failed', note: 'HTTP ' + r.status };
  let j; try { j = JSON.parse(r.text); } catch { return { ok: false, status: 'rejected', note: 'not JSON' }; }
  // Clarity text is stored as a fingerprint per perk hash so changes are flagged for review; it never changes scores by itself.
  const text = {}; for (const [h, v] of Object.entries(j || {})) text[h] = short(v);
  return { ok: true, status: 'updated', text, meta: { etag: hdr(r, 'etag'), version: short(r.text) } };
}

/* ---------- per weapon intelligence ---------- */
function buildIntel(o, index, lists, prev){
  const { E, parseWishlist } = o;
  const P = index.plugs, Wn = index.weapons;
  const nameOf = h => (P[h] || Wn[h] || {}).n || '', typeOf = h => (P[h] || Wn[h] || {}).t || '';
  // display names for normalized perk keys (the base name, not "Enhanced X")
  const label = new Map();
  for (const p of Object.values(P)){ const k = E.norm(p.n); if (!label.has(k) || !/enhanced/i.test(p.n)) label.set(k, p.n); }
  const lab = k => label.get(k) || k;
  let acc = null;
  lists.forEach((l, i) => { acc = parseWishlist(l.text, acc, i, l.mode, l.listName); });
  if (!acc) acc = parseWishlist('', null, 0, '', '');
  acc.sources = lists.map(l => l.listName);
  const trust = {}; for (const l of lists) trust[l.listName] = l.trust;
  E.setTrust(trust);
  const fpSources = h => {
    const out = {};
    for (const [map, tag] of [[acc.good, ''], [acc.trash, 't']]){
      for (const e of map.get(h) || []){ const id = lists[e.s].id + tag; (out[id] = out[id] || []).push([e.p.join(','), acc.notes[e.n], e.m, acc.notes[e.ti], e.g ? 1 : 0, acc.notes[e.c]]); }
    }
    for (const k in out) out[k] = short(out[k]);
    return out;
  };
  const w = {}; let reused = 0, recalculated = 0, unknown = 0;
  const counts = { weapons: 0, curated: 0, provisional: 0, none: 0, recs: 0, invalid: 0, dupes: 0, exotic: 0 };
  for (const h of acc.good.keys()) if (!Wn[h]) unknown++;
  const ver = E.VERSION + '|' + E.MECH_VERSION + '|' + E.RULES_VERSION;
  for (const [h, W] of Object.entries(Wn)){
    if (W.tier === 6){ counts.exotic++; continue; }
    counts.weapons++;
    const textFp = short([W.fh && P[W.fh] ? P[W.fh].d : '', ...['t1', 't2'].flatMap(c => (W.cols[c] || []).map(x => (P[x] || {}).d || ''))]);
    const fp = { s: fpSources(+h), p: short(W.cols), x: textFp, v: short(ver) };
    const old = prev && prev.w && prev.w[h];
    if (old && JSON.stringify(old.fp) === JSON.stringify(fp)){
      w[h] = Object.assign({}, old); delete w[h].ch; reused++;
    } else {
      recalculated++;
      const pool = {}; for (const c in W.cols) pool[c] = new Set(W.cols[c].map(x => E.norm(nameOf(x))));
      const prep = E.prepare(+h, acc, nameOf, typeOf);
      const v = E.validate(prep, pool);
      const e = { n: W.n, t: W.t, f: W.f, fp };
      if (prep){ e.lines = prep.lines; e.dupes = prep.dupes; }
      if (v.invalid) e.inv = v.invalid;
      if (v.recs.length){
        e.st = 'curated'; e.nrec = v.recs.length; e.cur = {};
        for (const id of E.EST_PROFILES){
          const prof = Object.assign({ id }, E.PROFILES[id]);
          const br = E.bestRolls(prep, v.recs, prof, null, 3);
          if (!br.rolls.length) continue;
          e.cur[id] = br.rolls.map(x => ({ a: cleanText(lab(x.a)), b: x.b ? cleanText(lab(x.b)) : '', n: x.n, by: x.curators.slice(0, 6).map(c => cleanText(c, 60)).filter(Boolean), fb: br.fallback ? 1 : 0 }));
        }
        if (prep.aegis) e.aegis = prep.aegis;
      } else {
        const pr = E.provisional(pool, W.t, null, 3, lab);
        if (pr){ e.st = 'provisional'; e.prov = pr; } else e.st = 'none';
      }
      w[h] = e;
    }
    const e = w[h];
    counts[e.st] = (counts[e.st] || 0) + 1;
    counts.recs += e.nrec || 0; counts.invalid += e.inv || 0; counts.dupes += e.dupes || 0;
  }
  return { w, counts, reused, recalculated, unknown, trust };
}

/* ---------- what changed and why ---------- */
const topOf = e => { const c = e && e.cur && (e.cur.pve || e.cur.pvp); if (c && c[0]) return c[0].a + ' + ' + c[0].b + ' (' + c[0].n + ' curator' + (c[0].n === 1 ? '' : 's') + ')';
  const p = e && e.prov && (e.prov.p.pve || e.prov.p.pvp); return p && p[0] ? p[0].an + ' + ' + p[0].bn + ' (engine estimate)' : ''; };
function diff(prev, cur, known, lists, at){
  const changes = [], fresh = [];
  const names = {}; for (const l of lists) { names[l.id] = l.listName; names[l.id + 't'] = l.listName + ' trash list'; }
  if (known && known.weapons){
    const k = new Set(known.weapons.map(String));
    for (const [h, e] of Object.entries(cur.w)) if (!k.has(h)) fresh.push({ h, n: e.n, t: e.t, at, st: e.st, top: topOf(e) });
  }
  if (!prev || !prev.w) return { changes, fresh };
  for (const [h, e] of Object.entries(cur.w)){
    const o = prev.w[h]; if (!o) continue;
    const before = topOf(o), after = topOf(e);
    if (before === after && o.st === e.st) continue;
    const why = [];
    if (o.st !== 'curated' && e.st === 'curated') why.push('Curator picks are now available (was an engine estimate)');
    if (o.st === 'curated' && e.st !== 'curated') why.push('No curator picks left for this weapon');
    const srcs = new Set([...Object.keys(o.fp.s || {}), ...Object.keys(e.fp.s || {})].filter(k => (o.fp.s || {})[k] !== (e.fp.s || {})[k]).map(k => names[k] || k));
    if (srcs.size) why.push('Picks changed in ' + [...srcs].join(', '));
    if (o.fp.p !== e.fp.p) why.push('Perk pool changed in the Bungie manifest');
    if (o.fp.x !== e.fp.x) why.push('Perk or frame description changed in the Bungie manifest (needs review)');
    if (o.fp.v !== e.fp.v) why.push('Engine or mechanics version changed');
    changes.push({ h, n: e.n, at, why: why.join('. ') || 'Top pick changed', before, after, kind: e.st });
  }
  return { changes, fresh };
}

/* ---------- sandbox watch: perk text changes and patch notes, for a human ---------- */
function sandbox(review, index, known, news, E, at){
  review = review || { open: [], done: [], notes: [] };
  // anything recorded against an older mechanics version was handled by whoever bumped MECH_VERSION
  for (const r of review.open.filter(r => r.mech !== E.MECH_VERSION)){ r.resolved = at; r.how = 'mechanics tags updated to ' + E.MECH_VERSION; review.done.unshift(r); }
  review.open = review.open.filter(r => r.mech === E.MECH_VERSION);
  if (known && known.text){
    const uses = {};
    for (const [h, W] of Object.entries(index.weapons)) for (const c of ['t1', 't2']) for (const x of W.cols[c] || []) (uses[x] = uses[x] || []).push(W.n);
    for (const W of Object.values(index.weapons)) if (W.fh) (uses[W.fh] = uses[W.fh] || []).push(W.n);
    for (const [h, p] of Object.entries(index.plugs)){
      if (!p.d || !known.text[h] || known.text[h] === p.d || !uses[h]) continue;
      if (review.open.some(r => r.h === h)) continue;
      const tagged = !!E.MECH[E.norm(p.n)];
      review.open.push({ h, n: p.n, kind: /intrinsic/i.test(p.t) ? 'frame' : 'perk', at, mech: E.MECH_VERSION, tagged,
        weapons: [...new Set(uses[h])].length, sample: [...new Set(uses[h])].slice(0, 5),
        why: 'Bungie changed this ' + (/intrinsic/i.test(p.t) ? 'frame' : 'perk') + "'s description." + (tagged ? ' Its mechanics tag may be out of date: scores keep the current tag until a person checks it.' : ' It has no mechanics tag, so scores are not affected.') });
    }
  }
  review.notes = mergeNews(review.notes, news, at);
  review.done = review.done.slice(0, 50);
  // the weapons each open item touches: the snapshot marks them with mr = 1 so they stay out of cleanup suggestions
  const hashes = new Set();
  for (const r of review.open) for (const [wh, W] of Object.entries(index.weapons)) if (W.fh === +r.h || ['t1', 't2'].some(c => (W.cols[c] || []).includes(+r.h))) hashes.add(wh);
  Object.defineProperty(review, 'weapons', { value: hashes, enumerable: false });
  return review;
}

/* ---------- self-healing for optional sources ---------- */
// 3 failed or rejected syncs in a row pause an optional source for 24 h (its last good copy stays in use); the first
// good sync after that clears the pause. Sources marked required in the registry are never paused.
const PAUSE_AFTER = 3, PAUSE_H = 24;
function pauseOrRestore(st, r, src, at){
  if (!st) return;
  if (r.status === 'updated' || r.status === 'unchanged'){ if (st.pausedUntil) st.restored = at; delete st.pausedUntil; st.failStreak = 0; return; }
  if (r.status === 'paused' || r.status === 'skipped') return;
  st.failStreak = (st.failStreak || 0) + 1;
  if (!src.required && st.failStreak >= PAUSE_AFTER) st.pausedUntil = new Date(Date.parse(at) + PAUSE_H * 3600e3).toISOString();
}

/* ---------- validation before publishing (malicious or malformed content never reaches the site) ---------- */
// Text that came from a wishlist (curator names, perk labels) is plain text only: no markup, no control characters,
// no script or data URL schemes, bounded length. This is defence in depth for the published file: every page still
// escapes the text and never uses it as a link. Removing one scheme can join the pieces around it into another
// ("javasjavascript:cript:"), so it repeats until nothing changes. "data:" only goes when a media type or a comma
// follows, so a name like "Raid data: week 2" stays as written. Text is cleaned, never rejected: one odd list line
// must not stop publishing.
const URL_SCHEME = /(?:javascript|vbscript):|data:\s*(?=[\w.+-]+\/|[,;])/gi;
function cleanText(s, n){
  let t = String(s == null ? '' : s).replace(/[<>`]/g, '').replace(/[\u0000-\u001f\u007f]/g, ' ');
  for (let was = null; was !== t;){ was = t; t = t.replace(URL_SCHEME, ''); }
  return t.trim().slice(0, n || 80);
}
const ST_OK = new Set(['curated', 'provisional', 'none']);
function validateSnapshot(doc){
  const bad = [];
  if (!doc || doc.schema !== SCHEMA || !doc.w || typeof doc.w !== 'object') return { ok: false, bad: ['snapshot has no schema ' + SCHEMA + ' weapon map'] };
  const n = Object.keys(doc.w).length;
  if (!n) return { ok: false, bad: ['no weapons'] };
  const counts = { curated: 0, provisional: 0, none: 0 };
  for (const [h, e] of Object.entries(doc.w)){
    if (!/^\d{1,10}$/.test(h)) { bad.push('bad weapon hash ' + String(h).slice(0, 20)); continue; }
    if (!e || typeof e.n !== 'string' || !e.n || !ST_OK.has(e.st)) { bad.push(h + ': missing name or status'); continue; }
    counts[e.st]++;
    for (const [p, rolls] of Object.entries(e.cur || {})){
      if (!Array.isArray(rolls)) { bad.push(h + ': picks for ' + p + ' are not a list'); continue; }
      for (const x of rolls) if (!x || typeof x.a !== 'string' || /[<>]/.test(x.a + (x.b || '') + (x.by || []).join('')) || !(x.n >= 0)) bad.push(h + ': malformed pick');
    }
  }
  const c = doc.counts || {};
  if (c.curated !== counts.curated || c.provisional !== counts.provisional) bad.push('counts do not match the weapon map');
  return { ok: !bad.length, bad: bad.slice(0, 20), weapons: n };
}

/* ---------- the run ---------- */
async function run(opts){
  const o = Object.assign({ env: process.env, force: false, dryRun: false, log: console.log, http: {} }, opts);
  o.http = Object.assign({ log: o.log }, o.http);
  const eng = o.engine || loadEngine(); o.E = eng.E; o.parseWishlist = eng.parseWishlist;
  const reg = o.registry || readJson(path.join(ROOT, 'intel', 'sources.json'), null);
  if (!reg || !Array.isArray(reg.sources)) throw new Error('intel/sources.json is missing or has no sources');
  const D = path.join(o.data, 'intel');
  const state = readJson(path.join(D, 'state.json'), { schema: SCHEMA, sources: {} });
  const history = readJson(path.join(D, 'history.json'), []);
  const latest = readJson(path.join(D, 'latest.json'), null);
  const prev = latest ? readJson(path.join(D, latest.file), null) : null;
  const known = readJson(path.join(D, 'known.json'), null);
  const at = nowIso(), t0 = Date.now();
  const runRec = { at, ok: false, published: false, sources: {} };
  const save = () => { if (o.dryRun) return; writeJson(path.join(D, 'state.json'), state, true); writeJson(path.join(D, 'history.json'), [runRec, ...history].slice(0, KEEP_HISTORY), true); };
  state.schema = SCHEMA; state.lastAttempt = at; state.schedule = SCHEDULE; state.everyHours = EVERY_H; state.sources = state.sources || {};

  // rollback / unpin only move the latest pointer
  if (o.rollback){
    const f = 'v/' + o.rollback + '/intel.json', snap = readJson(path.join(D, f), null);
    const meta = (state.snapshots || []).find(s => s.version === o.rollback);
    if (!snap || !meta || short(fs.readFileSync(path.join(D, f), 'utf8')) !== meta.sha) throw new Error('snapshot ' + o.rollback + ' is missing or does not match its checksum');
    if (!o.dryRun) writeJson(path.join(D, 'latest.json'), Object.assign({}, meta, { schema: SCHEMA, file: f, at, rolledBack: true }), true);
    state.pin = o.rollback; runRec.ok = true; runRec.published = true; runRec.note = 'Rolled back to ' + o.rollback + ' and pinned (run with unpin to resume publishing)';
    save(); o.log(runRec.note); return { ok: true, published: true, rollback: o.rollback };
  }
  if (o.unpin){ delete state.pin; runRec.note = 'Unpinned'; }

  const S = (id, r, src) => {
    const st = state.sources[id] = Object.assign(state.sources[id] || {}, { lastAttempt: at, status: r.status, note: r.note || '' });
    // error history: the last 10 failed or rejected tries per source (kept across runs in state.json)
    if (r.status === 'failed' || r.status === 'rejected') st.errors = [{ at, status: r.status, note: (r.note || '').slice(0, 200) }, ...(st.errors || [])].slice(0, 10);
    if (src){ st.name = src.name; st.type = src.type; st.url = src.url; st.enabled = isUsable(src); st.trust = src.trust; st.activities = src.activities || []; st.curator = src.curator || ''; st.category = src.category || ''; st.authorization = src.authorization || ''; st.modes = src.modes || (src.mode ? [src.mode] : []); st.license = src.license || {}; }
    if ((r.status === 'updated' || r.status === 'unchanged') && r.live !== false) st.lastSuccess = at;   // a fallback to the last good copy (live === false, or a status like 'cached' this source's own code never sets) is never a successful live sync
    if (r.meta) Object.assign(st, Object.fromEntries(Object.entries(r.meta).filter(([, v]) => v !== '' && v != null)));
    if (r.version) st.version = r.version;
    st.validation = r.live === false ? 'not checked live: using cached copy (original: ' + r.status + ')' : r.status === 'rejected' ? 'rejected: ' + r.note : r.status === 'skipped' ? 'not checked' : r.status === 'failed' ? 'failed' : r.status === 'paused' ? 'paused: last good copy' : 'passed';
    st.usingLastGood = !!(r.ok && (r.status === 'failed' || r.status === 'rejected' || r.status === 'paused' || r.live === false));
    runRec.sources[id] = r.status;
  };

  // 1. manifest
  const msrc = reg.sources.find(s => s.type === 'bungie-manifest');
  let man;
  try { man = await syncManifest(msrc, state.sources[msrc.id] || {}, o); } catch (e){ man = { ok: false, status: 'failed', note: e.message }; }
  if (!man.ok){
    const c = readJson(path.join(o.cache, 'manifest-index.json'), null);
    // live: false -- reaching this branch already means the live check did not succeed (missing/invalid key,
    // 401/403, throttling, a bad response, whatever man.status already names); falling back to cache here is
    // never a genuine confirmation, regardless of man's own original status, so this is set unconditionally.
    if (c){ man = Object.assign({}, man, { ok: true, live: false, index: c.index, version: c.version, note: man.note + '; using cached manifest ' + c.version }); }
  }
  S(msrc.id, man, msrc);
  // checked only advances on a genuine live Bungie confirmation (man.live !== false); a cache fallback
  // (missing/invalid key, 401/403, throttling, any other reason man.ok became true only via the cache
  // lookups above) keeps the previous checked timestamp, so downstream staleness detection
  // (tools/ops/ops.js's own manifest-lag check, which reads this field directly) is never fooled into
  // thinking the manifest was actually re-verified when it was not.
  if (man.version) { state.manifest = { version: man.version, checked: man.live !== false ? at : (state.manifest || {}).checked, changed: man.status === 'updated' ? at : (state.manifest || {}).changed }; state.sources[msrc.id].version = man.version; }
  if (!man.ok){ runRec.note = 'No usable manifest: ' + man.note; save(); o.log(runRec.note); return { ok: false, published: false, note: runRec.note }; }
  o.log('manifest ' + man.version + ' (' + man.status + '), ' + Object.keys(man.index.weapons).length + ' weapons');

  // 2. wishlists
  const lists = [];
  for (const src of reg.sources.filter(s => s.type === 'dim-wishlist')){
    if (!src.enabled){ S(src.id, { ok: true, status: 'skipped', note: 'Disabled in the registry' }, src); continue; }
    if (!src.license || src.license.ok !== true || src.authorization === 'permission-required'){ S(src.id, { ok: true, status: 'skipped', note: src.authorization === 'permission-required' ? 'Permission required: ' + ((src.license || {}).requires || '') : 'Licence not confirmed' }, src); continue; }
    const prevSt = state.sources[src.id] || {};
    let r;
    if (prevSt.pausedUntil && Date.parse(prevSt.pausedUntil) > Date.parse(at) && !src.required && !o.force){
      // paused after repeated failures: the last good copy is used and the source is tried again when the pause ends
      const file = path.join(o.cache, 'src', src.id + '.txt'), has = fs.existsSync(file);
      r = { ok: has, status: 'paused', note: 'Paused after ' + (prevSt.failStreak || 0) + ' failed syncs until ' + prevSt.pausedUntil + '; using the last good copy', text: has ? fs.readFileSync(file, 'utf8') : '' };
    } else r = await syncList(src, prevSt, o);
    S(src.id, r, src);
    pauseOrRestore(state.sources[src.id], r, src, at);
    o.log('list ' + src.id + ': ' + r.status + (r.note ? ' (' + r.note + ')' : ''));
    if (r.text) lists.push({ id: src.id, listName: src.appList || src.name, mode: src.mode || '', trust: src.trust ?? 1, text: r.text });
  }
  // 3. news and clarity (never block a run)
  let news = [];
  for (const src of reg.sources.filter(s => s.type === 'bungie-news' || s.type === 'clarity')){
    if (!src.enabled){ S(src.id, { ok: true, status: 'skipped', note: src.type === 'clarity' ? 'Disabled: ' + ((src.license || {}).requires || '') : 'Disabled in the registry' }, src); continue; }
    let r; try { r = src.type === 'clarity' ? await syncClarity(src, state.sources[src.id] || {}, o) : await syncNews(src, o); } catch (e){ r = { ok: false, status: 'failed', note: e.message }; }
    S(src.id, r, src); if (r.items) news = r.items;
  }
  // stale sources: enabled and licensed, but no successful sync for 3 days
  state.stale = reg.sources.filter(s => s.enabled && (s.license || {}).ok === true && s.type !== 'clarity')
    .filter(s => { const t = (state.sources[s.id] || {}).lastSuccess; return !t || Date.parse(at) - Date.parse(t) > 72 * 3600e3; }).map(s => s.id);
  runRec.stale = state.stale;
  const usable = lists.length;
  if (!usable){ runRec.note = 'No wishlist could be read and no last good copy exists'; save(); o.log(runRec.note); return { ok: false, published: false, note: runRec.note }; }

  // 4. rebuild, validated against the manifest
  const built = buildIntel(o, man.index, lists, prev);
  // sandbox watch first, so weapons touched by a change waiting for a person carry mr = 1 (kept out of cleanup)
  const review = sandbox(readJson(path.join(D, 'review.json'), null), man.index, known, news, o.E, at);
  for (const [h, e] of Object.entries(built.w)){ if (review.weapons.has(h)) e.mr = 1; else delete e.mr; }
  o.log('weapons ' + built.counts.weapons + ': ' + built.counts.curated + ' curated, ' + built.counts.provisional + ' engine estimates, ' + built.counts.none + ' none; recalculated ' + built.recalculated + ', reused ' + built.reused);
  const content = { schema: SCHEMA, engine: { v: o.E.VERSION, mech: o.E.MECH_VERSION, rules: o.E.RULES_VERSION }, manifest: man.version,
    sources: lists.map(l => ({ id: l.id, list: l.listName, trust: l.trust, version: (state.sources[l.id] || {}).version || '' })), trust: built.trust, counts: built.counts, w: built.w };
  const dataHash = short(content);

  // 5. changes and sandbox watch
  const { changes, fresh } = diff(prev, built, known, lists, at);
  const chgFile = readJson(path.join(D, 'changes.json'), { changes: [], fresh: [] });
  chgFile.changes = [...changes, ...chgFile.changes].slice(0, KEEP_CHANGES);
  chgFile.fresh = [...fresh, ...chgFile.fresh].slice(0, 100);
  // the last few change notes ride along with each weapon so the Why panel can say what changed
  const byH = {}; for (const c of chgFile.changes) (byH[c.h] = byH[c.h] || []).length < 3 && byH[c.h].push({ at: c.at, why: c.why, before: c.before });
  for (const [h, e] of Object.entries(built.w)) if (byH[h]) e.ch = byH[h];
  const knownNext = { weapons: Object.keys(man.index.weapons).filter(h => man.index.weapons[h].tier === 5).map(Number), text: Object.fromEntries(Object.entries(man.index.plugs).filter(([, p]) => p.d).map(([h, p]) => [h, p.d])) };

  // 6. publish only validated, changed data
  let refuse = '';
  if (prev && prev.counts){
    if (built.counts.weapons < prev.counts.weapons * 0.5) refuse = 'weapon count fell from ' + prev.counts.weapons + ' to ' + built.counts.weapons;
    else if (prev.counts.recs > 100 && built.counts.recs < prev.counts.recs * 0.5) refuse = 'validated picks fell from ' + prev.counts.recs + ' to ' + built.counts.recs;
  }
  if (!built.counts.weapons) refuse = 'no weapons indexed';
  const vs = validateSnapshot(Object.assign({ schema: SCHEMA }, content));
  if (!refuse && !vs.ok) refuse = 'validation failed (' + vs.bad.slice(0, 3).join('; ') + ')';
  runRec.validation = vs.ok ? 'passed' : vs.bad.slice(0, 5);
  const changed = dataHash !== state.lastDataHash || o.force;
  Object.assign(runRec, { ms: Date.now() - t0, weapons: built.counts.weapons, recs: built.counts.recs, provisional: built.counts.provisional,
    newWeapons: fresh.length, changed: changes.length, recalculated: built.recalculated, review: review.open.length });
  if (refuse){ runRec.note = 'Not published: ' + refuse + '. The last good data stays live.'; save(); o.log(runRec.note); return { ok: false, published: false, note: runRec.note }; }
  runRec.ok = true; state.lastSuccess = at;
  if (!o.dryRun){
    writeJson(path.join(D, 'changes.json'), chgFile); writeJson(path.join(D, 'review.json'), review, true);
    writeJson(path.join(D, 'known.json'), knownNext);
  }
  if (!changed){ runRec.note = 'No change in validated data, nothing published'; save(); o.log(runRec.note); return { ok: true, published: false, dataHash }; }
  if (state.pin){ runRec.note = 'New data built but not published: pinned to ' + state.pin; save(); o.log(runRec.note); return { ok: true, published: false, pinned: state.pin }; }
  // held: the engine checks that run before the sync failed (workflow step), so new data is not published
  if (o.hold){ runRec.ok = false; runRec.held = true; runRec.note = 'Not published: ' + o.hold + '. The last good data stays live.'; save(); o.log(runRec.note); return { ok: false, published: false, held: true, note: runRec.note }; }
  const version = at.slice(0, 16).replace(/[-:]/g, '').replace('T', '-') + '-' + dataHash.slice(0, 6);
  const file = 'v/' + version + '/intel.json';
  const doc = Object.assign({ version, at }, content);
  let bytes = 0, shaDoc = '';
  if (!o.dryRun){
    const t = writeJson(path.join(D, file), doc); bytes = t.length; shaDoc = short(t);
    // checked read back before the pointer moves: a broken write never becomes "latest"
    const back = readJson(path.join(D, file), null);
    if (!back || back.version !== version || Object.keys(back.w).length !== Object.keys(doc.w).length) throw new Error('snapshot did not read back cleanly');
    const meta = { version, at, file, sha: shaDoc, bytes, counts: built.counts, engine: content.engine, manifest: man.version };
    writeJson(path.join(D, 'latest.json'), Object.assign({ schema: SCHEMA }, meta), true);
    state.snapshots = [meta, ...(state.snapshots || []).filter(s => s.version !== version)].slice(0, KEEP_SNAPSHOTS);
    const keep = new Set(state.snapshots.map(s => s.version));
    const vdir = path.join(D, 'v'); for (const d of fs.readdirSync(vdir)) if (!keep.has(d)) fs.rmSync(path.join(vdir, d), { recursive: true, force: true });
  }
  state.lastDataHash = dataHash; state.lastPublished = at; state.version = version;
  Object.assign(runRec, { published: !o.dryRun, version, bytes, note: (o.dryRun ? 'Dry run: would publish ' : 'Published ') + version });
  save(); o.log(runRec.note);
  return { ok: true, published: !o.dryRun, version, dataHash, changes, fresh, review, counts: built.counts };
}

/* ---------- CLI ---------- */
if (require.main === module){
  const a = process.argv.slice(2), arg = k => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : ''; };
  const data = arg('--data') || path.join(ROOT, 'intel-data'), cache = arg('--cache') || path.join(ROOT, '.intel-cache');
  run({ data, cache, force: a.includes('--force'), dryRun: a.includes('--dry-run'), rollback: arg('--rollback'), unpin: a.includes('--unpin'), hold: arg('--hold') })
    .then(r => {
      const st = readJson(path.join(data, 'intel', 'state.json'), {}), h = (readJson(path.join(data, 'intel', 'history.json'), [])[0]) || {};
      if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'published=' + (r.published ? 'true' : 'false') + '\nok=' + (r.ok ? 'true' : 'false') + '\nstale=' + (st.stale || []).join(',') + '\nnote=' + (h.note || '').replace(/\n/g, ' ') + '\n');
      if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, '### Roll intelligence sync\n\n' + (h.note || '') + '\n\n| Source | Status | Last success | Note |\n|---|---|---|---|\n' +
        Object.entries(st.sources || {}).map(([id, x]) => '| ' + id + ' | ' + (x.status || '') + ' | ' + (x.lastSuccess || 'never') + ' | ' + (x.note || '').replace(/\|/g, '/') + ' |').join('\n') +
        '\n\nWeapons ' + (h.weapons || 0) + ', validated picks ' + (h.recs || 0) + ', engine estimates ' + (h.provisional || 0) + ', new weapons ' + (h.newWeapons || 0) + ', changed ' + (h.changed || 0) + ', for review ' + (h.review || 0) + (st.stale && st.stale.length ? '\n\n**Stale sources:** ' + st.stale.join(', ') : '') + '\n');
      process.exit(r.ok ? 0 : 1);
    })
    .catch(e => { console.error('sync failed: ' + (e && e.stack || e)); if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, 'published=false\nok=false\n'); process.exit(1); });
}
module.exports = { run, classifyNews, mergeNews, buildIndex, checkList, fetchRetry, fetchBungieKeyed, BUNGIE_ORIGIN, loadEngine, diff, sandbox, validateSnapshot, cleanText, pauseOrRestore, incomplete, SCHEDULE, SCHEMA };
