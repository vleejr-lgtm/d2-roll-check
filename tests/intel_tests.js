// Roll intelligence sync tests. Run: node tests/intel_tests.js  (tests/e2e_intel.py runs it in CI)
// Real parser, real rollengine.js, real tools/intel/sync.js; the network and the Bungie manifest are fakes.
process.exitCode = 97;   // unfinished: only the process.exit at the end of this suite replaces it (tests/e2e_result_integrity.py)
const fs = require('fs'), path = require('path'), os = require('os');
const S = require('../tools/intel/sync.js');
let pass = 0, fail = 0;
const ok = (c, m, x) => { if (c){ pass++; console.log('  ok  ', m); } else { fail++; console.log('  FAIL', m, x !== undefined ? JSON.stringify(x) : ''); } };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'intel-'));
const DATA = path.join(tmp, 'data'), CACHE = path.join(tmp, 'cache');
const engine = S.loadEngine();

/* ---- fake manifest ---- */
const PL = { 1: ['Arrowhead Brake', 'Barrel'], 2: ['Corkscrew Rifling', 'Barrel'], 3: ['Accurized Rounds', 'Magazine'], 4: ['Tactical Mag', 'Magazine'],
  10: ['Outlaw', 'Trait'], 11: ['Rapid Hit', 'Trait'], 12: ['Feeding Frenzy', 'Trait'], 20: ['Kill Clip', 'Trait'], 21: ['Rampage', 'Trait'], 22: ['Explosive Payload', 'Trait'],
  23: ['Opening Shot', 'Trait'], 30: ['Enhanced Outlaw', 'Enhanced Trait'], 50: ['Veist Stinger', 'Origin Trait'], 60: ['Aggressive Frame', 'Intrinsic'] };
function manifest(extraWeapon, payloadText){
  const items = {};
  for (const [h, [n, t]] of Object.entries(PL)) items[h] = { displayProperties: { name: n, description: n === 'Explosive Payload' ? (payloadText || 'Rounds explode.') : n + ' text' }, itemTypeDisplayName: t, plug: { plugCategoryIdentifier: 'x' } };
  const weapon = (n, t, tier, sets) => ({ displayProperties: { name: n }, itemType: 3, itemTypeDisplayName: t, inventory: { tierType: tier },
    sockets: { socketCategories: [{ socketCategoryHash: 3956125808, socketIndexes: [0] }, { socketCategoryHash: 4241085061, socketIndexes: [1, 2, 3, 4, 5, 6] }],
      socketEntries: [{ singleInitialItemHash: 60 }, ...sets.map(s => ({ randomizedPlugSetHash: s })), { singleInitialItemHash: 0 }] } });
  items[1001] = weapon('Test Hand Cannon', 'Hand Cannon', 5, [501, 502, 503, 504, 505]);
  items[1002] = weapon('New Pulse', 'Pulse Rifle', 5, [501, 502, 506, 507]);
  items[1003] = weapon('Some Exotic', 'Hand Cannon', 6, [501]);
  for (let i = 0; i < 4; i++) items[1100 + i] = weapon('Filler ' + i, 'Auto Rifle', 5, [501, 502, 503, 504]);
  if (extraWeapon) items[1004] = weapon('Brand New Gun', 'Scout Rifle', 5, [501, 502, 506, 507]);
  const ps = l => ({ reusablePlugItems: l.map(h => ({ plugItemHash: h, currentlyCanRoll: true })) });
  const sets = { 501: ps([1, 2]), 502: ps([3, 4]), 503: ps([10, 30, 11, 12]), 504: ps([20, 21, 22]), 505: ps([50]), 506: ps([11, 22]), 507: ps([20, 21]) };
  return { items, sets };
}
/* ---- fake network ---- */
const net = { mver: 'm1', man: manifest(), lists: {}, etag: {}, fail: {}, calls: [], news: [{ Title: 'Destiny 2 Update 9.7.1', Link: '/7_9.7.1', PubDate: '2026-11-25', UniqueIdentifier: 'n1' }, { Title: 'This Week in Destiny', Link: '/twid', UniqueIdentifier: 'n2' }] };
const res = (status, text, headers) => ({ status, ok: status >= 200 && status < 300, headers: { get: k => (headers || {})[k.toLowerCase()] || null }, text: async () => text });
async function fakeFetch(url, init){
  net.calls.push(url);
  const H = (init && init.headers) || {};
  if (net.fail[url] && net.fail[url].n-- > 0) return res(net.fail[url].code || 500, 'boom');
  if (url.includes('/Platform/Destiny2/Manifest/')){
    if (!H['X-API-Key']) return res(401, '{}');
    return res(200, JSON.stringify({ Response: { version: net.mver, jsonWorldComponentContentPaths: { en: { DestinyInventoryItemDefinition: '/c/items-' + net.mver + '.json', DestinyPlugSetDefinition: '/c/sets-' + net.mver + '.json' } } } }));
  }
  if (url.includes('/c/items-')) return res(200, JSON.stringify(net.man.items));
  if (url.includes('/c/sets-')) return res(200, JSON.stringify(net.man.sets));
  if (url.includes('NewsArticles')) return res(200, JSON.stringify({ Response: { NewsArticles: net.news } }));
  if (url in net.lists){
    const body = net.lists[url], tag = '"' + require('crypto').createHash('md5').update(body).digest('hex') + '"';
    if (H['If-None-Match'] === tag) return res(304, '');
    return res(200, body, { etag: tag });
  }
  return res(404, 'not found');
}
const U = { com: 'https://raw.example/voltron.txt', aeg: 'https://raw.example/aegis.txt', cla: 'https://raw.example/clarity.json' };
const cart = (item, t1, t2, who) => '//notes:' + who + ' (PvE): pick |tags:pve\n' + [1, 2].flatMap(b => [3, 4].map(m => 'dimwishlist:item=' + item + '&perks=' + [b, m, t1, t2].join(','))).join('\n') + '\n\n';
const BASE = 'title:Test\n' + cart(1001, 10, 20, 'pandapaxxy') + cart(1001, 10, 20, 'YeezyGT') + cart(1001, 23, 20, 'someone') + cart(1100, 11, 21, 'pandapaxxy') + cart(1101, 12, 22, 'pandapaxxy') + cart(1102, 10, 21, 'pandapaxxy') + cart(1103, 11, 22, 'pandapaxxy');
net.lists[U.com] = BASE;
net.lists[U.aeg] = '//notes:Aegis S 4/4 MW: Range\ndimwishlist:item=1001&perks=10,20\n\n';
const REG = { schema: 1, sources: [
  { id: 'manifest', name: 'Bungie manifest', url: 'https://www.bungie.net/Platform/Destiny2/Manifest/', type: 'bungie-manifest', enabled: true, license: { ok: true }, expect: { minWeapons: 3 } },
  { id: 'voltron', name: 'Community', appList: 'Community', url: U.com, type: 'dim-wishlist', enabled: true, trust: 1, license: { ok: true }, expect: { minLines: 10 } },
  { id: 'aegis', name: 'Aegis', appList: 'Aegis', mode: 'pve', url: U.aeg, type: 'dim-wishlist', enabled: true, trust: 1.5, license: { ok: true }, expect: { minLines: 1 } },
  { id: 'news', name: 'Bungie news', url: 'https://www.bungie.net/Platform/Content/Rss/NewsArticles/0/', type: 'bungie-news', enabled: true, license: { ok: true } },
  { id: 'clarity', name: 'Clarity', url: U.cla, type: 'clarity', enabled: true, license: { ok: false, requires: 'Written permission' } } ] };
const quiet = () => {};
const go = (extra) => S.run(Object.assign({ data: DATA, cache: CACHE, registry: REG, engine, env: { BUNGIE_AUTOMATION_API_KEY: 'k' }, log: quiet, http: { fetch: fakeFetch, base: 1 } }, extra || {}));
const J = f => JSON.parse(fs.readFileSync(path.join(DATA, 'intel', f), 'utf8'));

(async () => {
  console.log('1. first run publishes validated, versioned data');
  let r = await go();
  ok(r.ok && r.published, 'published', r);
  let latest = J('latest.json'), doc = J(latest.file), state = J('state.json');
  ok(doc.w[1001].st === 'curated' && doc.w[1001].cur.pve[0].a === 'Outlaw' && doc.w[1001].cur.pve[0].b === 'Kill Clip', 'Test Hand Cannon: Outlaw + Kill Clip', doc.w[1001].cur && doc.w[1001].cur.pve);
  ok(doc.w[1001].cur.pve[0].n === 3, 'backed by 3 distinct curators (pandapaxxy, YeezyGT, Aegis), not 9 lines', doc.w[1001].cur.pve[0]);
  ok(doc.w[1001].inv >= 1, 'Opening Shot pick dropped: not in the perk pool', doc.w[1001].inv);
  ok(doc.w[1002].st === 'provisional' && doc.w[1002].prov.p.pve.length, 'New Pulse has no curator picks: engine estimate', doc.w[1002].st);
  ok(doc.w[1002].prov.engine && doc.w[1002].prov.mech, 'estimates carry the engine and mechanics version');
  ok(!doc.w[1003], 'exotics are not indexed for rolls');
  ok(doc.trust.Aegis === 1.5 && doc.trust.Community === 1, 'registry trust weights published per list', doc.trust);
  ok(state.sources.clarity.status === 'skipped' && /permission/i.test(state.sources.clarity.note), 'Clarity skipped: licence not confirmed', state.sources.clarity);
  ok(!net.calls.includes(U.cla), 'Clarity never downloaded');
  ok(state.sources.voltron.lastSuccess && state.sources.voltron.version && state.sources.voltron.lines === 28, 'source health recorded (success, version, lines)', state.sources.voltron);
  // 05I: This Week in Destiny is a relevant article and is listed too (it used to be dropped by the keyword filter)
  ok(J('review.json').notes.length === 2 && J('review.json').notes.every(n => n.status === 'to review' && !('description' in n)) && /9\.7\.1/.test(J('review.json').notes.map(n => n.title).join()), 'patch notes listed for review, not turned into rules', J('review.json').notes);
  const v1 = latest.version;

  console.log('2. nothing changed: no downloads beyond checks, nothing published');
  net.calls = [];
  r = await go();
  ok(r.ok && !r.published, 'not published', r);
  ok(!net.calls.some(u => u.includes('/c/items-')), 'manifest tables not downloaded again (same version)');
  ok(J('state.json').sources.voltron.status === 'unchanged', 'wishlist answered 304 (ETag)', J('state.json').sources.voltron.status);
  ok(J('history.json').length === 2 && J('history.json')[0].published === false, 'run logged in history');

  console.log('3. new manifest: new weapon, changed perk text');
  net.mver = 'm2'; net.man = manifest(true, 'Rounds explode for 20% more damage.');
  r = await go();
  ok(r.published, 'published');
  const ch = J('changes.json');
  ok(ch.fresh.some(f => f.h === '1004' && f.st === 'provisional'), 'Brand New Gun found as new, with an engine estimate', ch.fresh);
  const rv = J('review.json');
  ok(rv.open.some(x => x.n === 'Explosive Payload' && x.tagged !== undefined && x.weapons >= 2), 'Explosive Payload text change flagged for a human with affected weapons', rv.open);
  const h3 = J('history.json')[0];
  ok(h3.recalculated > 0 && h3.recalculated < h3.weapons + 1, 'only weapons whose inputs changed are recalculated', h3);

  console.log('4. curator picks appear for a provisional weapon');
  net.lists[U.com] = BASE + cart(1002, 11, 20, 'pandapaxxy');
  r = await go();
  const c4 = J('changes.json').changes.find(c => c.h === '1002');
  ok(r.published && c4 && /now available/.test(c4.why) && /engine estimate/.test(c4.before), 'New Pulse: curator picks replace the estimate, with the reason and the old pick', c4);
  doc = J(J('latest.json').file);
  ok(doc.w[1002].ch && doc.w[1002].ch[0].why, 'change note rides with the weapon for the Why panel');

  console.log('5. bad downloads never replace good data');
  const before = J('latest.json').version;
  net.lists[U.com] = BASE.split('\n').filter(l => l.startsWith('dimwishlist:')).slice(0, 12).join('\n');
  r = await go();
  ok(J('state.json').sources.voltron.status === 'rejected' && /fell/.test(J('state.json').sources.voltron.note), 'list that shrank by over 40% rejected', J('state.json').sources.voltron);
  ok(J('state.json').sources.voltron.usingLastGood && J('state.json').sources.voltron.lastSuccess < J('state.json').sources.voltron.lastAttempt, 'rejected download is not a successful sync; last good copy in use');
  ok(J('latest.json').version === before, 'last good data still live');
  net.lists[U.com] = '<!DOCTYPE html><html>rate limited</html>';
  r = await go();
  ok(/HTML/.test(J('state.json').sources.voltron.note), 'HTML error page rejected');
  net.lists[U.com] = BASE + cart(1002, 11, 20, 'pandapaxxy');
  net.fail[U.com] = { n: 2, code: 503 };
  r = await go();
  ok(J('state.json').sources.voltron.validation === 'passed', 'two 503s then success: retried with backoff', J('state.json').sources.voltron);
  net.fail[U.com] = { n: 9, code: 500 };
  r = await go();
  ok(r.ok && J('state.json').sources.voltron.status === 'failed' && /last good/.test(J('state.json').sources.voltron.note), 'always 500: failed, last good copy used', J('state.json').sources.voltron);
  delete net.fail[U.com];
  const eh = J('state.json').sources.voltron.errors || [];
  ok(eh.length >= 3 && eh.every(e => e.at && e.status && e.note) && eh.length <= 10, 'error history kept per source (last 10 failed or rejected tries)', eh.map(e => e.status));

  console.log('5b. permission required never syncs, even when enabled');
  REG.sources.push({ id: 'paid', name: 'Some site', url: 'https://raw.example/paid.txt', type: 'dim-wishlist', enabled: true, authorization: 'permission-required', category: 'community-ratings', license: { ok: true, requires: 'Written permission' }, expect: { minLines: 1 } });
  net.lists['https://raw.example/paid.txt'] = 'dimwishlist:item=1001&perks=10,20\n';
  net.calls.length = 0; r = await go();
  ok(!net.calls.includes('https://raw.example/paid.txt') && J('state.json').sources.paid.status === 'skipped' && /Permission required/.test(J('state.json').sources.paid.note) && J('state.json').sources.paid.enabled === false, 'permission-required source skipped, not downloaded, shown as not enabled', J('state.json').sources.paid);
  REG.sources.pop();
  const real = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'intel', 'sources.json'), 'utf8')).sources;
  ok(real.every(s => s.category && s.authorization && Array.isArray(s.modes) && s.license), 'every registry source has category, authorization, modes and licence');
  ok(real.filter(s => s.authorization === 'permission-required').every(s => !s.enabled) && real.find(s => s.id === 'clarity').authorization === 'permission-required', 'Clarity, godroll.tv and light.gg: permission required and disabled');

  console.log('6. manifest problems');
  // Positive control first, so we have a genuine live "checked" timestamp to compare a fallback against:
  // Bungie confirms the same version, live, and checked/lastSuccess both genuinely advance.
  r = await go();
  const liveChecked1 = J('state.json').manifest.checked, liveSuccess1 = J('state.json').sources.manifest.lastSuccess;
  ok(r.ok && J('state.json').sources.manifest.status === 'unchanged' && !!liveChecked1 && !!liveSuccess1,
    'genuine live confirmation: status unchanged, checked and lastSuccess both set', J('state.json').sources.manifest);

  net.mver = 'm3'; const keep = net.man; net.man = { items: {}, sets: {} };
  r = await go();
  ok(r.ok && /cached manifest/.test(J('state.json').sources.manifest.note), 'empty manifest rejected, cached manifest used', J('state.json').sources.manifest);
  ok(J('state.json').sources.manifest.status === 'failed' && /^not checked live: using cached copy/.test(J('state.json').sources.manifest.validation)
    && J('state.json').manifest.checked === liveChecked1,
    'upstream rejection + cache fallback: original failure status preserved (never relabelled "unchanged"), validation names the cache fallback explicitly, checked timestamp does not advance (no false recovery)', J('state.json').sources.manifest);
  ok(J('state.json').sources.manifest.lastSuccess === liveSuccess1,
    'upstream rejection + cache fallback: lastSuccess does not advance either (never a successful live sync)');
  net.man = keep; net.mver = 'm2';

  r = await go({ env: {} });
  ok(r.ok && /No BUNGIE_AUTOMATION_API_KEY/.test(J('state.json').sources.manifest.note), 'no API key: cached manifest used');
  ok(J('state.json').sources.manifest.status === 'cached' && J('state.json').manifest.checked === liveChecked1
    && J('state.json').sources.manifest.lastSuccess === liveSuccess1,
    'no automation key + cache fallback: same distinct status, same frozen checked/lastSuccess as the rejection case above (both fallback paths behave identically for freshness purposes)');
  const warnLines = [];
  r = await go({ env: {}, log: m => warnLines.push(m) });
  ok(warnLines.some(m => /^::warning::No BUNGIE_AUTOMATION_API_KEY: using the cached manifest/.test(m)), 'no automation key with a cached manifest: a visible warning is logged, not a silently healthy run', warnLines);

  // Positive control, again, after two fallback runs: once Bungie actually answers again, checked/lastSuccess
  // genuinely advance past the frozen value -- proves the freeze above was real and reversible, not a permanent
  // stuck state.
  r = await go();
  ok(r.ok && J('state.json').manifest.checked !== liveChecked1 && J('state.json').sources.manifest.lastSuccess !== liveSuccess1,
    'a real live check after the fallbacks advances checked/lastSuccess again (the freeze was not permanent)',
    { before: liveChecked1, after: J('state.json').manifest.checked });

  console.log('7. rollback and pin');
  r = await go({ rollback: v1 });
  ok(r.ok && J('latest.json').version === v1 && J('latest.json').rolledBack, 'latest points back at the first snapshot');
  net.lists[U.aeg] += '//notes:Aegis A\ndimwishlist:item=1100&perks=11,21\n\n';
  r = await go();
  ok(!r.published && J('latest.json').version === v1 && /pinned/.test(J('history.json')[0].note), 'pinned: new data is built but not published', J('history.json')[0]);
  r = await go({ unpin: true });
  ok(r.published && J('latest.json').version !== v1, 'unpin resumes publishing');
  let threw = false; try { await go({ rollback: '20990101-0000-ffffff' }); } catch { threw = true; }
  ok(threw, 'rollback to a missing snapshot refused');

  console.log('8. suspicious output is not published');
  const keep2 = net.man; net.mver = 'm4'; net.man = manifest(); for (const h of [1100, 1101, 1102, 1103]) delete net.man.items[h];
  r = await go();
  ok(J('state.json').sources.manifest.status === 'failed' && /fell/.test(J('state.json').sources.manifest.note) && J('latest.json').counts.weapons >= 6, 'manifest that lost most weapons rejected, last good kept', J('state.json').sources.manifest);
  net.man = keep2;

  console.log('9. snapshots are pruned and checksummed');
  const st = J('state.json');
  ok(st.snapshots.length >= 3 && st.snapshots.every(s => fs.existsSync(path.join(DATA, 'intel', s.file))), 'every listed snapshot exists', st.snapshots.length);
  ok(S.checkList('dimwishlist:item=1', { expect: { minLines: 1 } }, null) === '', 'checkList accepts a tiny valid list');

  console.log('news: only Destiny articles go to review (05I; titles as the live feed has had them)');
  {
    const C = (title, slug, description) => S.classifyNews({ title, link: 'https://www.bungie.net/7/en/News/Article/' + slug, description }).status;
    for (const [t, s] of [['Marathon Mid-Season 2 Update Preview', 'mid_season_2_preview'], ['Marathon Update 1.1.5.3', 'marathon_update_1_1_5_3'], ['Marathon Development Update - Nightfall Refresh and Symbiosis', 'nightfallrefreshandsymbiosis'], ['Update 1.2', 'marathon_update_1_2']])
      ok(C(t, s) === 'excluded', 'excluded: ' + t);
    for (const [t, s] of [['Destiny 2 Update 9.7.0.6', 'destiny_2_update_9_7_0_6'], ['This Week in Destiny', 'twid_10_01'], ['TWID: Sandbox tuning', 'news_1'], ['Hotfix 9.7.0.7', 'destiny_2_update_9_7_0_7'], ['Destiny 2 and Marathon: weekend update', 'weekend']])
      ok(C(t, s) === 'to review', 'to review: ' + t);
    ok(C('Bungie Community Update – October 2026', 'bungiecommunityupdate_10_27') === 'quarantined', 'neutral and unidentified: quarantined');
    ok(C('Bungie Community Update', 'community', 'News from Marathon and a Destiny 2 sandbox update.') === 'to review', 'a mixed announcement with a neutral title is kept');
    ok(C('Ordnance Heist', 'ordnance_heist', 'A new Marathon mode update.') === 'excluded' && C('Ordnance Heist', 'ordnance_heist') === 'quarantined', 'the summary decides when the title says nothing');
    ok(C('Marathon weapon tuning', 'x', 'Changes also reach Destiny 2.') === 'quarantined', 'conflicting signals: quarantined');
    ok(C('Weapons update', 'weapons', '') === 'quarantined', 'the publisher alone proves nothing');
    const old = [{ status: 'to review', seen: 'a', id: '1', title: 'Marathon Update 1.1.5', link: 'https://www.bungie.net/7/en/News/Article/marathon_update_1_1_5' },
      { status: 'to review', seen: 'a', id: '2', title: 'Destiny 2 Update 9.7.0.5', link: 'https://www.bungie.net/7/en/News/Article/destiny_2_update_9_7_0_5' },
      { status: 'reviewed', seen: 'a', id: '3', title: 'Marathon note a person already handled', link: 'https://www.bungie.net/7/en/News/Article/done' },
      { status: 'to review', seen: 'a', id: '4', title: 'Bungie Community Update', link: 'https://www.bungie.net/7/en/News/Article/community' }];
    const m = S.mergeNews(old, [], 'b'), by = Object.fromEntries(m.map(n => [n.id, n]));
    ok(by[1].status === 'excluded' && by[1].reason === 'Marathon article' && by[1].title === old[0].title && by[1].link === old[0].link && by[1].seen === 'a', 'a queued Marathon entry is marked excluded with a reason, nothing else rewritten', by[1]);
    ok(by[2].status === 'to review' && by[3].status === 'reviewed' && by[4].status === 'quarantined', 'Destiny stays; a decided entry is untouched; unidentified is set aside');
    const again = S.mergeNews(m, [{ id: '4', title: 'Bungie Community Update', link: 'https://www.bungie.net/7/en/News/Article/community', description: 'Destiny 2 sandbox changes' },
      { id: '99-republished', title: 'Destiny 2 Update 9.7.0.5', link: 'https://www.bungie.net/7/en/News/Article/Destiny_2_Update_9_7_0_5?x=1', description: '' }], 'c');
    ok(again.length === 4 && again.find(n => n.id === '4').status === 'to review' && !again.find(n => n.id === '4').reason, 'review state is kept across syncs, a republished article is not added twice, and a summary can lift a quarantine', again);
    ok(JSON.stringify(S.mergeNews(again, [], 'd')) === JSON.stringify(S.mergeNews(S.mergeNews(again, [], 'd'), [], 'e')), 'stable when nothing changes');
    const flood = Array.from({ length: 60 }, (_, i) => ({ id: 'm' + i, title: 'Marathon Update ' + i, link: '/marathon_update_' + i, description: '' }));
    const f = S.mergeNews(again, flood, 'f');
    ok(f.filter(n => n.status === 'to review').length === 2 && f.filter(n => n.status === 'excluded').length === 40, 'other games\' articles never push Destiny notes off the list', f.length);
  }

  console.log('text from wishlists is cleaned, never rejected (CodeQL js/incomplete-url-scheme-check)');
  {
    const c = (s, n) => S.cleanText(s, n || 300);
    const left = /(?:javascript|vbscript):|data:\s*(?=[\w.+-]+\/|[,;])|[<>`\u0000-\u001f\u007f]/i;
    const hostile = ['javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'javasjavascript:cript:alert(1)', 'javajavasjavascript:cript:script:alert(1)', 'javasdata:text/html,cript:alert(1)',
      'jav<ascript:alert(1)', 'data:text/html,<script>alert(1)</script>', 'data: text/html;base64,AAAA', 'data:,x', 'dadata:,ta:,x', 'vbscript:msgbox', 'vbvbscript:script:x',
      'x javascript:javascript:y', 'java\u0000script:x', '<img src=x onerror=alert(1)>', '`${alert(1)}`', 'a\r\nb\u007f'];
    for (const s of hostile){ const out = c(s); ok(!left.test(out) && c(out) === out, 'cleaned and stable: ' + JSON.stringify(s), out); }
    ok(c('javasjavascript:cript:alert(1)') === 'alert(1)', 'a nested scheme does not survive one pass');
    for (const s of ['Aegis: Endgame PvE', 'Raid data: week 2', 'Metadata: v2', 'Mr. Data', 'JavaScript Jones', "O'Brien \"The Roll\"", '@everyone', 'Team A/B: PvP', 'Frenzy + Kill Clip'])
      ok(c(s) === s, 'an ordinary name stays as written: ' + s, c(s));
    ok(S.cleanText('x'.repeat(200), 60).length === 60 && S.cleanText(null) === '' && S.cleanText(undefined) === '', 'length stays bounded and a missing name is empty');
  }

  console.log('automation key: destination and redirect safety (never an unrestricted proxy for this key)');
  {
    ok(S.BUNGIE_ORIGIN === 'https://www.bungie.net/', 'the one allowed key-bearing origin is exactly https://www.bungie.net/');
    let threw = null;
    try { await S.fetchBungieKeyed('https://attacker.example/Platform/Destiny2/Manifest/', 'realkey', { fetch: async () => { throw new Error('network should never be reached'); } }); }
    catch (e){ threw = e; }
    ok(threw && /refused: automation key only attaches to/.test(threw.message) && /attacker\.example/.test(threw.message),
      'a non-bungie.net URL is refused before any network call (the fetch stub above would throw if it were ever reached)', threw && threw.message);

    let redirectFollowed = false;
    const redirectFetch = async (u, init) => {
      if (u === 'https://www.bungie.net/Platform/Destiny2/Manifest/') return res(302, '', { location: 'https://attacker.example/steal' });
      if (u === 'https://attacker.example/steal'){ redirectFollowed = true; return res(200, '{}'); }
      return res(404, '');
    };
    const redirectResult = await S.fetchBungieKeyed('https://www.bungie.net/Platform/Destiny2/Manifest/', 'realkey', { fetch: redirectFetch, tries: 1 });
    ok(!redirectFollowed && redirectResult.status === 302 && !redirectResult.ok,
      'a 302 from bungie.net is never followed to another host (redirect: manual passed to fetch; the attacker URL is never actually requested; the 3xx comes back as-is for the caller to reject)', { redirectFollowed, redirectResult });

    // item 6: a synthetic, deliberately-wrong "production" key value must never appear on any outbound
    // request this module makes with the automation key's own call sites -- proves no fallback exists.
    // Each header is reduced to a boolean (matches the expected synthetic key, or absent) before it is ever
    // kept: CodeQL's js/clear-text-logging rule flags any value read from an X-API-Key header that reaches
    // console.log, even a synthetic test string, so the raw value never reaches ok()'s own logging path.
    const seenAuthHeaderOk = [];
    const captureFetch = async (u, init) => { const h = init && init.headers && init.headers['X-API-Key']; seenAuthHeaderOk.push(h === undefined || h === null || h === 'synthetic-automation-key-0000'); return fakeFetch(u, init); };
    const r6 = await S.run({ data: DATA, cache: CACHE, registry: REG, engine,
      env: { BUNGIE_AUTOMATION_API_KEY: 'synthetic-automation-key-0000', BUNGIE_API_KEY: 'synthetic-production-key-9999' },
      log: quiet, http: { fetch: captureFetch, base: 1 }, force: true });
    ok(r6.ok, 'run with both a distinct synthetic automation key and a distinct synthetic production key present still succeeds', r6);
    ok(seenAuthHeaderOk.length > 0 && seenAuthHeaderOk.every(Boolean),
      'every X-API-Key header this run ever sent was either absent or exactly the synthetic automation key -- never the distinct synthetic production key, proving no fallback to BUNGIE_API_KEY exists even when it is present', seenAuthHeaderOk);

    // item 5 of the Dec 19 2026 corrective pass: an invalid/rejected automation key (upstream 401/403) must
    // never advance freshness, must classify as a fallback (live: false), and must never retry with the
    // production key.
    const rejectFetch = async (u) => res(403, '');
    const r7 = await S.run({ data: DATA, cache: CACHE, registry: REG, engine,
      env: { BUNGIE_AUTOMATION_API_KEY: 'synthetic-automation-key-0000', BUNGIE_API_KEY: 'synthetic-production-key-9999' },
      log: quiet, http: { fetch: rejectFetch, base: 1 }, force: true });
    ok(r7.ok, 'a run against a 403-rejecting upstream still completes (cache fallback), not a hard failure', r7);
    const manifest7 = J('state.json').sources.manifest;
    ok(manifest7 && manifest7.validation && /^not checked live: using cached copy/.test(manifest7.validation),
      'a rejected (403) automation key is reported as a cache fallback, not a live success', manifest7 && manifest7.validation);

    // item 5: throttling (429 / Bungie ErrorCode 36 with ThrottleSeconds) must behave the same way -- never
    // advance freshness, never fall back to the production key.
    let throttleCalls = 0;
    const throttleFetch = async (u) => { throttleCalls++; return res(429, JSON.stringify({ ErrorCode: 36, ThrottleSeconds: 1 })); };
    const r8 = await S.run({ data: DATA, cache: CACHE, registry: REG, engine,
      env: { BUNGIE_AUTOMATION_API_KEY: 'synthetic-automation-key-0000', BUNGIE_API_KEY: 'synthetic-production-key-9999' },
      log: quiet, http: { fetch: throttleFetch, base: 1 }, force: true });
    ok(r8.ok, 'a run against a throttling (429) upstream still completes (cache fallback)', r8);
    const manifest8 = J('state.json').sources.manifest;
    ok(manifest8 && manifest8.validation && /^not checked live: using cached copy/.test(manifest8.validation),
      'a throttled automation key check is reported as a cache fallback, not a live success', manifest8 && manifest8.validation);
    ok(throttleCalls > 0, 'the throttling fetch stub was actually exercised', throttleCalls);
  }

  console.log('\n' + pass + ' passed, ' + fail + ' failed');
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(fail ? 1 : 0);
})().catch(e => { console.log('  FAIL crashed', e.stack); process.exit(1); });
