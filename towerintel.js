/* Tower vendor notification engine (Tower 2.0). Pure functions, no DOM, no network: tower.html feeds it Bungie's
   GetVendors answer and this returns a structured state per map pin. Also loaded by tests/tower_tests.js in node.

   Bungie has no "this pin glows" field. The state below is rebuilt from documented signals only, and every reason says
   which signal it came from, so the page can explain itself and the calibration report can compare it with the game.

   Task 03B (Nov 29): the in-game Director pulse and the app's own purchasing notes are separate. Every vendor gets
   independent classifications (availability, claimable rewards, engrams, reputation, exchanges, purchases, blocked
   purchases, new stock, quests, data completeness) and, from them, one Director tier:
     confirmed (green, pulses)  a signal Bungie exposes directly: claimable rank reward, free item, reward waiting
     inferred  (cyan, pulses)   likely in game but not exposed as such: new stock, NexusAttention, engrams for Rahool,
                                a rank at its cap (reset), Xûr here this weekend. Labelled inferred, with a confidence
     advisory  (no pulse)       the app's own note: a blocked purchase, or an exchange you can afford. Never a glow:
                                owning a currency or affording something does not make the game pulse
     none / unknown / away      no signal / Bungie didn't send enough / not at the Tower
   Signals used (Bungie.net API docs: DestinyVendorItemState, VendorItemStatus, DestinyProgressionRewardItemState):
   - action:  rank reward Earned, not Claimed, ClaimAllowed            → "Rank reward ready"
              sale item Free (131072), not Owned, purchasable           → "Free item"
              sale item RewardAvailable (2, deprecated but still read)  → "Reward waiting"
              sale item NexusAttention (512)                            → "Bungie flags this item for attention"
              an exchange you can afford that uses a vendor currency    → "You can spend 3 Strange Coins here"
   - block:   any of the above with a non zero sale status, or a rank reward earned but not ClaimAllowed
   - new:     sale item New (8)
   - inferred (labelled as such): engrams in this character's Engrams bucket → Master Rahool
   - unknown: Bungie sent no vendor component or no stock list for this vendor (never shown as "nothing to do")
   An item is blocked when saleStatus is non zero, failureIndexes is non empty, an unlock it needs is not set, or a cost is
   short. Overall state priority (documented, tested): away > action > block > new > unknown > idle. A vendor with one
   ready service and one blocked service is "action"; the blocked service is still listed.
   - shown, never a reason by itself: Featured, Ending, OnSale, Owned, DailyOffer, Locked and unknown bits
   Common currencies (Glimmer, Bright Dust, Silver, Legendary Shards, and anything at least 3 Tower vendors charge)
   never cause a glow.
   Task 03C (Nov 29): rank rewards are also read from the Rank Rewards screen (category.rank_rewards_seasonal), the rank
   track is found through the manifest faction, one blocked evaluation covers every rule, already acquired rewards are
   ignored, an incomplete read never clears a notification, and reads are ordered by account, character, request and
   Bungie's timestamps (acceptRead). See docs/tower-intelligence.md, Task 03C. */
(function(root){
  'use strict';
  /* ---------- enums ---------- */
  const AUG = [[1, 'Incomplete'], [2, 'RewardAvailable'], [4, 'Complete'], [8, 'New'], [16, 'Featured'], [32, 'Ending'], [64, 'OnSale'],
    [128, 'Owned'], [256, 'WideView'], [512, 'NexusAttention'], [1024, 'SetDiscount'], [2048, 'PriceDrop'], [4096, 'DailyOffer'], [8192, 'Charity'],
    [16384, 'SeasonalRewardExpiration'], [32768, 'BestDeal'], [65536, 'Popular'], [131072, 'Free'], [262144, 'Locked'], [524288, 'Paracausal'],
    [1048576, 'Cryptarch'], [2097152, 'ArtifactPerkOwned'], [4194304, 'Savings'], [8388608, 'Ineligible'], [16777216, 'ArtifactPerkBoosted']];
  // Task 03C: augments that stop a claim (Bungie's DestinyVendorItemState: Locked, Ineligible) and that mean it was
  // already taken (Owned, Complete). A RewardAvailable or Free item with either set is not a notification.
  const AUG_BLOCK = 262144 | 8388608, AUG_TAKEN = 128 | 4;
  // Display category identifiers from DestinyVendorDefinition.displayCategories (manifest, verified Nov 29 2026):
  // Zavala, Shaxx, Xûr and the other rank vendors list their rank rewards under category.rank_rewards_seasonal. Their
  // progression definitions (Vanguard Rank, Xûr Rank...) define no rewardItems, so rewardItemStates stays empty in live
  // data: the rank reward is the sale item in this screen. Reward tracks (Call to Arms, Weekly: Vanguard Arms Rewards)
  // use category_vendor_rewards and quartermaster_rewards.
  const RANK_CAT = /rank_rewards/i, TRACK_CAT = /^(category_vendor_rewards|quartermaster_rewards)$/i;
  const SALE = [[1, 'NoInventorySpace', 'Your inventory is full for this item'], [2, 'NoFunds', 'Not enough currency'], [4, 'NoProgression', 'Vendor rank too low'],
    [8, 'NoUnlock', 'Locked: needs an unlock first'], [16, 'NoQuantity', 'Sold out'], [32, 'OutsidePurchaseWindow', 'Not on sale right now'],
    [64, 'NotAvailable', 'Not available to you'], [128, 'UniquenessViolation', 'You can only hold one'], [256, 'UnknownError', 'Bungie reported an unknown error'],
    [512, 'AlreadySelling', 'Already selling'], [1024, 'Unsellable', 'Can\'t be sold'], [2048, 'SellingInhibited', 'Selling is blocked'],
    [4096, 'AlreadyOwned', 'You already own it'], [8192, 'DisplayOnly', 'Shown for reference, earned elsewhere']];
  const REWARD = [[1, 'Invisible'], [2, 'Earned'], [4, 'Claimed'], [8, 'ClaimAllowed']];
  const bitsOf = (n, table) => {
    n = n >>> 0; const out = []; let rest = n;
    for (const [b, name] of table) if (n & b){ out.push(name); rest &= ~b; }
    for (let b = 1; rest && b <= 0x80000000 && b > 0; b <<= 1) if (rest & b){ out.push('bit ' + b); rest &= ~b; }   // unknown values stay visible
    return out;
  };
  const decodeAugments = n => bitsOf(n || 0, AUG);
  const decodeSale = n => bitsOf(n || 0, SALE.map(([b, k]) => [b, k]));
  const saleText = n => SALE.filter(([b]) => (n || 0) & b).map(x => x[2]);
  const decodeReward = n => bitsOf(n || 0, REWARD);

  /* ---------- vendor identity registry ----------
     Hashes are Bungie's stable DestinyVendorDefinition hashes (the same ones DIM uses). Names are a fallback for when
     Bungie issues a new hash for the same vendor; a match by name only is reported as such in the diagnostics.
     role: shown in the activity panel. pos: default map spot in percent of the 2576 x 1406 map (edge 1 = off map left). */
  // pos: percent of the in-game Tower map screen (16:9). at: how the spot was found: 'icon' = the vendor's own icon sits
  // there on the in-game map screenshot; 'glow' = matched by which pin glowed in game; 'guess' = an unlabelled icon spot,
  // not confirmed; 'edge' = off the visible map (drawn on the left edge with ‹, like the game). Move pins overrides all.
  const VENDORS = [
    { key: 'zavala', name: 'Commander Zavala', hashes: [69482069], re: /zavala/i, role: 'Vanguard', pos: [54.67, 84.15], at: 'icon' },
    { key: 'shaxx', name: 'Lord Shaxx', hashes: [3603221665], re: /shaxx/i, role: 'Crucible', pos: [44.75, 78.67], at: 'icon' },
    // Calibrated Nov 28 from the owner's in-game Director screenshot (In-Game-Tower.png, 2000 x 933, zoomed and cropped):
    // game px = (-336.04 + 23.398 * x%, -325.14 + 13.084 * y%), fitted on Rahool, Banshee, Tess, Shaxx and Zavala (every
    // residual under 1.1 px) and confirmed by the walls: no other offset or scale lines the map's edges up better.
    // Identity by glyph: the site draws Bungie's own mapIcon for each vendor hash, and the same glyph sits in game.
    // Xûr: his IX icon is in the Bazaar (fixed spot since The Final Shape). The old spot (48.08, 70.96) was a glow guess.
    { key: 'xur', name: 'Xûr', hashes: [2190858386], re: /^x[uû]r$|agent of the nine/i, role: 'Agent of the Nine', pos: [25.94, 34.02], at: 'icon', zone: 'bazaar', weekend: true },
    { key: 'saint14', name: 'Saint-14', hashes: [765357505], re: /saint-?14/i, role: 'Trials of Osiris', pos: [91.76, 45.33], at: 'icon' },
    { key: 'saladin', name: 'Lord Saladin', hashes: [895295461], re: /saladin/i, role: 'Iron Banner', pos: [2.6, 46, 1], at: 'edge' },
    // Nov 29: the owner's second in-game screenshot (1405 x 1008) shows the Annex. Fitted on Xûr, Rahool, Banshee, Shaxx,
    // Zavala and Ikora (site % = 0.06107 x - 14.109, 0.08200 y + 6.865; residual under 0.2 %), checked on the Courtyard
    // landing zone (52.34, 48.85 vs 52.36, 48.77). The Drifter's own map glyph (drawn by the site) sits there at (11.36, 59.18).
    { key: 'drifter', name: 'The Drifter', hashes: [248695599], re: /drifter/i, role: 'Gambit', pos: [11.36, 59.18], at: 'icon', zone: 'annex' },
    { key: 'banshee', name: 'Banshee-44', hashes: [672118013], re: /banshee/i, role: 'Gunsmith', pos: [44.25, 69.48], at: 'icon' },
    { key: 'rahool', name: 'Master Rahool', hashes: [2255782930], re: /rahool|cryptarch/i, role: 'Cryptarch', pos: [47.08, 58.81], at: 'icon' },
    // Ada-1: her arch glyph is in the Annex at game px 239, 378 = (0.49, 37.86), at the map's left edge (drawn just inside).
    // The old guessed spot (57.42, 60.3) shows a different, unidentified glyph in game.
    { key: 'ada', name: 'Ada-1', hashes: [350061650], re: /ada-?1/i, role: 'Armor and shaders', pos: [1.2, 37.86], at: 'icon', zone: 'annex' },
    { key: 'ikora', name: 'Ikora Rey', hashes: [1976548992], re: /ikora/i, role: 'Vanguard', pos: [19.41, 54.89], at: 'icon' },
    // confirmed Nov 29: the same glyph in game at (15.27, 54.84), where the guess already was
    { key: 'hawthorne', name: 'Suraya Hawthorne', hashes: [3347378076], re: /hawthorne/i, role: 'Clan', pos: [15.27, 54.84], at: 'icon' },
    { key: 'tess', name: 'Tess Everis', hashes: [3361454721], re: /tess|eververse/i, role: 'Eververse', pos: [56.67, 65.63], at: 'icon' },
    { key: 'eva', name: 'Eva Levante', hashes: [919809084], re: /\beva\b/i, role: 'Event vendor', pos: [2.6, 66, 1], at: 'edge' },
    { key: 'lostlights', name: 'Monument to Lost Lights', hashes: [], re: /monument to lost lights/i, role: 'Exotic archive', pos: [48.12, 69.41], at: 'icon' },
    { key: 'seasonspast', name: 'Monument to Seasons Past', hashes: [], re: /monument to seasons past/i, role: 'Legendary archive', pos: [48.12, 64.29], at: 'icon' },
    { key: 'questarchive', name: 'Quest Archive', hashes: [], re: /quest archive/i, role: 'Quest archive', pos: [56.93, 55.57], at: 'icon' },
    { key: 'amanda', name: 'Amanda Holliday', hashes: [460529231], re: /amanda|holliday/i, role: 'Shipwright', pos: [80.17, 58.52], at: 'guess' }
  ];
  // Map landmarks in the same percent space as the pins (16:9 map, 0..100), measured on assets/tower-map.webp: the
  // walkable area of each zone. Used to place and test pins against the map's own features, not screenshot pixels.
  const ZONES = { bazaar: { name: 'Bazaar', box: [6, 28, 31, 60] }, courtyard: { name: 'Courtyard', box: [34, 34, 63, 88] }, hangar: { name: 'Hangar', box: [61, 28, 98, 70] } };
  const inZone = (pos, z) => { const b = (ZONES[z] || {}).box; return !!b && pos[0] >= b[0] && pos[0] <= b[2] && pos[1] >= b[1] && pos[1] <= b[3]; };
  // Non vendor markers. Only spots seen on the owner's in-game map: the Courtyard fast travel icon (circle with the down
  // arrow) at game px 889, 313 of In-Game-Tower.png. Others are left out until a reference shows them.
  const LANDMARKS = [{ key: 'courtyard-lz', kind: 'landing', name: 'Courtyard landing zone (fast travel)', pos: [52.36, 48.77], at: 'icon', zone: 'courtyard' },
    // Nov 29 screenshot: the Annex fast travel icon at game px 383, 760
    { key: 'annex-lz', kind: 'landing', name: 'Annex landing zone (fast travel)', pos: [9.28, 69.19], at: 'icon', zone: 'annex' }];
  const identify = (vh, name) => {
    const byHash = VENDORS.find(v => v.hashes.includes(+vh)); if (byHash) return { id: byHash, by: 'hash' };
    const byName = VENDORS.find(v => v.re.test(name || '')); return byName ? { id: byName, by: 'name' } : { id: null, by: '' };
  };
  // Keyword rules for sub screens, only where a word points at exactly one vendor. Deliberately missing: iron, trials,
  // osiris, cipher, exotic, engram, armor, weapons. Those exist at several vendors, so a sub screen that only matches
  // them stays unmapped and is listed in the diagnostics rather than being attached to the wrong pin.
  const KEYWORDS = [[/vanguard|nightfall|\bstrikes?\b/i, 'zavala'], [/\bcrucible\b|competitive|glory|valor/i, 'shaxx'], [/gambit|infamy/i, 'drifter'],
    [/gunsmith/i, 'banshee'], [/eververse|bright dust/i, 'tess'], [/strange (coin|gear|favor|offers?)/i, 'xur'], [/cryptarch|decrypt/i, 'rahool'], [/\bclan\b/i, 'hawthorne']];
  const AMBIGUOUS = /iron|trials|osiris|cipher|exotic|engram|armou?r|weapons?/i;

  // the last word of a vendor's name as a whole word ("Commander Zavala" → /\bZavala\b/i)
  const lastWord = name => new RegExp('\\b' + name.split(/\s+/).pop().replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\b', 'i');
  const plural = (n, name) => n === 1 || /s$/i.test(name) ? name : name + 's';
  /* ---------- currencies ---------- */
  const COMMON = new Set([3159615086 /* Glimmer */, 1022552290 /* Legendary Shards */, 2817410917 /* Bright Dust */, 3147280338 /* Silver */]);
  const VAULT_BUCKET = 138197802;
  // What you hold, one source per item so nothing is counted twice:
  // 1. the vendor currency lookup (GetVendors component 600): what Bungie says this character can spend at vendors
  // 2. otherwise profile currencies, then profile and character inventories (vault excluded: vaulted items can't be spent)
  function balances(profile, vendorsResp, cid){
    const out = {}, src = {};
    const look = (((vendorsResp || {}).currencyLookups || {}).data || {}).itemQuantities;
    if (look && Object.keys(look).length){ for (const [h, q] of Object.entries(look)){ out[h] = q; src[h] = 'vendor currency lookup'; } }
    const sum = (items, label, skip) => { const t = {}; for (const it of items || []){ if (skip && skip(it)) continue; t[it.itemHash] = (t[it.itemHash] || 0) + (it.quantity || 1); }
      for (const [h, q] of Object.entries(t)) if (!(h in out)){ out[h] = q; src[h] = label; } };
    sum((((profile || {}).profileCurrencies || {}).data || {}).items, 'profile currencies');
    // profile inventory and this character's inventory are separate places: add them together for items not yet known
    const pi = {}, ci = {};
    for (const it of (((profile || {}).profileInventory || {}).data || {}).items || []) if (it.bucketHash !== VAULT_BUCKET) pi[it.itemHash] = (pi[it.itemHash] || 0) + (it.quantity || 1);
    for (const it of ((((profile || {}).characterInventories || {}).data || {})[cid] || {}).items || []) ci[it.itemHash] = (ci[it.itemHash] || 0) + (it.quantity || 1);
    for (const h of new Set([...Object.keys(pi), ...Object.keys(ci)])) if (!(h in out)){ out[h] = (pi[h] || 0) + (ci[h] || 0); src[h] = pi[h] && ci[h] ? 'profile + character inventory' : pi[h] ? 'profile inventory' : 'character inventory'; }
    return { have: out, src, lookup: !!(look && Object.keys(look).length) };
  }
  // A currency is common when Bungie's list says so, or when at least 3 different Tower vendors charge it
  function commonSet(vendors){
    const users = new Map();
    for (const v of vendors) for (const s of Object.values(v.sales || {})) for (const c of s.costs || []) if (c.quantity > 0){ const u = users.get(c.itemHash) || new Set(); u.add(v.group || v.vh); users.set(c.itemHash, u); }
    const out = new Set(COMMON); for (const [h, u] of users) if (u.size >= 3) out.add(h);
    return out;
  }

  /* ---------- reputation track (Task 03C) ---------- */
  // Which progression is this vendor's rank, and where the character's copy of it comes from. Order: the vendor answer's
  // progressionHash, then the manifest (DestinyVendorDefinition.factionHash → DestinyFactionDefinition.progressionHash,
  // verified Nov 29 2026: Zavala → Vanguard Tactical → Vanguard Rank 457612306, Xûr → The Nine → Xûr Rank 2411069437),
  // then the character's faction progression (component 202 factions[factionHash], which carries its progressionHash).
  // ctx.progressions = 202 progressions, ctx.factions = 202 factions, ctx.factionDefs = faction definitions by hash.
  function progressionOf(v, ctx){
    ctx = ctx || {};
    const pr = v.vc && v.vc.progression, faction = (v.def && v.def.factionHash) || 0;
    const fdef = faction && ctx.factionDefs ? ctx.factionDefs[faction] : null;
    const cfac = faction && ctx.factions ? ctx.factions[faction] : null;
    let hash = 0, hashSrc = '';
    if (pr && pr.progressionHash){ hash = pr.progressionHash; hashSrc = 'vendor answer (400)'; }
    else if (fdef && fdef.progressionHash){ hash = fdef.progressionHash; hashSrc = 'manifest: faction ' + faction + ' progressionHash'; }
    else if (cfac && cfac.progressionHash){ hash = cfac.progressionHash; hashSrc = 'character factions (202)'; }
    let cprog = null, cSrc = '';
    if (hash && ctx.progressions && ctx.progressions[hash]){ cprog = ctx.progressions[hash]; cSrc = 'character progressions (202)'; }
    else if (cfac && (!hash || !cfac.progressionHash || cfac.progressionHash === hash)){ cprog = cfac; cSrc = 'character factions (202)'; }
    return { hash, hashSrc, faction, cprog, cSrc };
  }
  // an item that is a reward to take, not a purchase: RewardAvailable, Free, the rank reward screen, a free track reward
  const claimItem = i => !!(i.reward || i.free || i.rankReward || i.trackReward);

  /* ---------- one vendor ---------- */
  // v: { vh, name, def, vc, sales, catOf }   ctx: { nameOf, isGear, have, common, now }
  function analyzeVendor(v, ctx){
    const nameOf = ctx.nameOf || (h => 'Unknown item'), have = ctx.have || {}, common = ctx.common || COMMON;
    const reasons = [], ignored = [], items = [], missing = [];
    const add = (k, t, src, extra) => { const key = k + '|' + (extra && extra.key || t); if (!reasons.some(r => r.key === key)) reasons.push(Object.assign({ k, t, src, key, scope: 'character', conf: 'api' }, extra || {})); };
    if (!v.vc) missing.push('vendor component (400)');
    if (!v.salesKnown) missing.push('sales (402)');
    else if (v.noSales) missing.push('this vendor\'s stock list (402)');
    // rank rewards
    const pr = v.vc && v.vc.progression;
    // The character's own progression (profile component 202) is the authoritative copy of the rank. Task 03C: the
    // track is found from the vendor answer's progressionHash, else from the manifest (vendor factionHash →
    // DestinyFactionDefinition.progressionHash), else from the character's factions map (202 factions[factionHash]).
    const tr = progressionOf(v, ctx);
    const cprog = tr.cprog;
    const rStates = cprog && Array.isArray(cprog.rewardItemStates) ? cprog.rewardItemStates : pr && pr.rewardItemStates;
    const rSrc = cprog ? tr.cSrc + ' rewardItemStates' : 'vendor progression rewardItemStates';
    // explicit missing checks: a real rank 0 (or cap 0) on the character never falls back to the vendor's copy
    const val = k => cprog && cprog[k] != null ? cprog[k] : pr && pr[k] != null ? pr[k] : null;
    const level = val('level'), levelCap = val('levelCap');
    const hasRank = !!(pr || cprog);
    let rewards = 0, claimable = 0, blockedR = 0;
    if (hasRank && Array.isArray(rStates)){
      rStates.forEach((s, i) => {
        const inv = s & 1, earned = s & 2, claimed = s & 4, allowed = s & 8;
        if (!earned || claimed){ return; }
        if (inv){ ignored.push('Rank reward ' + (i + 1) + ' is earned but invisible'); return; }
        rewards++;
        if (allowed){ claimable++; add('action', 'Rank reward ready to claim' + (level != null ? ' (rank ' + level + ')' : ''), rSrc + ': Earned + ClaimAllowed', { key: 'rank' }); }
        else { blockedR++; add('block', 'Rank reward earned but Bungie says it can\'t be claimed yet', rSrc + ': Earned without ClaimAllowed', { key: 'rankblock' }); }
      });
    } else if (v.vc && !hasRank) ignored.push('No reputation track on this vendor' + (tr.hash ? ' in this answer (manifest track ' + tr.hash + ' not in the character\'s progressions)' : ''));
    // at the cap the game offers a rank reset at the vendor; Bungie has no field for it, so it is an inferred notification
    const atCap = !!(hasRank && levelCap > 0 && level != null && level >= levelCap);
    if (atCap && !claimable) add('new', 'Rank ' + level + ' is at the cap (' + levelCap + '): the game likely offers a rank reset here (inferred: Bungie has no field for it)', rSrc + ': level >= levelCap', { key: 'cap', conf: 'inferred (medium)' });
    // sale items
    let newCount = 0;
    const spend = new Map(), services = new Map();
    for (const [ix, s] of Object.entries(v.sales || {})){
      const aug = s.augments || 0, ss = s.saleStatus || 0, names = decodeAugments(aug);
      const costs = (s.costs || []).filter(c => c.quantity > 0).map(c => ({ h: c.itemHash, q: c.quantity, have: have[c.itemHash] || 0, common: common.has(c.itemHash) }));
      const short = costs.filter(c => c.have < c.q);
      const fails = (s.failureIndexes || []).map(i => ((v.def && v.def.failureStrings) || [])[i]).filter(Boolean);
      const locks = (s.unlockStatuses || []).filter(u => u && u.isSet === false).length;
      const failN = (s.failureIndexes || []).length;
      let why = fails.length ? fails.slice() : saleText(ss).filter(t => !(short.length && /currency/i.test(t)));
      if (!fails.length && failN) why.push('Bungie says it can\'t be bought (failure code ' + s.failureIndexes.join(', ') + ')');
      if (locks) why.push('Locked: needs an unlock first');
      if (aug & 8388608) why.push('Bungie marks it Ineligible');
      else if (aug & 262144) why.push('Bungie marks it Locked');
      why = [...new Set(why)];
      // Task 03C: one blocked evaluation for every rule (sale status, failure codes, unlocks, costs, Locked / Ineligible)
      const blocked = !!ss || failN > 0 || locks > 0 || short.length > 0 || !!(aug & AUG_BLOCK);
      const owned = !!(aug & 128), taken = !!(aug & AUG_TAKEN);
      const catId = (v.catIdOf || {})[ix] || '';
      // RewardAvailable together with Owned or Complete = already acquired (Bungie: Owned "already acquired", Complete
      // "this item or its rewards are complete"): kept in the diagnostics, never a notification
      const it = { vh: v.vh, ix: +ix, h: s.itemHash, n: nameOf(s.itemHash), costs, short, fails, why, aug, failN, locks, augNames: names, ss, saleNames: decodeSale(ss), blocked, isNew: !!(aug & 8),
        reward: !!(aug & 2) && !taken, free: !!(aug & 131072) && !taken, attention: !!(aug & 512), exchange: false, cat: (v.catOf || {})[ix] || '', catId, q: s.quantity || 1,
        apiPurchasable: s.apiPurchasable, rankReward: RANK_CAT.test(catId) && !taken, trackReward: TRACK_CAT.test(catId) && !taken && !costs.length };
      const vendorCur = costs.filter(c => !c.common);
      it.exchange = vendorCur.length > 0;
      items.push(it);
      const label = it.n;
      if ((aug & 2) && taken) ignored.push(label + ': RewardAvailable with ' + (owned ? 'Owned' : 'Complete') + ' (already acquired, not a notification)');
      if (it.reward) add(blocked ? 'block' : 'action', (blocked ? 'Reward waiting but blocked: ' : 'Reward waiting: ') + label + (blocked ? ' (' + why.join('; ') + ')' : ''), 'sale augments: RewardAvailable, not Owned or Complete', { key: 'rw' + ix });
      if (it.free) add(blocked ? 'block' : 'action', (blocked ? 'Free item blocked: ' : 'Free item to collect: ') + label + (blocked ? ' (' + why.join('; ') + ')' : ''), 'sale augments: Free, not Owned', { key: 'fr' + ix });
      // the rank reward screen: a reward you can take now is Bungie's own claimable rank reward (confirmed); one that
      // needs the next rank or earlier rewards first is normal and only listed in the diagnostics
      if (it.rankReward){
        if (!blocked) add('action', 'Rank reward ready to claim: ' + label, 'sale item in the Rank Rewards screen (' + catId + '): purchasable now, not Owned', { key: 'rr' + ix });
        else ignored.push(label + ' (rank reward): not claimable yet: ' + (why.join('; ') || 'blocked'));
      }
      // a free item on a reward track you can take now: likely a game notification, but not proven: inferred
      if (it.trackReward && !it.free && !it.reward){
        if (!blocked) add('new', 'Reward to collect on ' + (it.cat || 'a reward track') + ': ' + label + ' (inferred: free and claimable now)', 'sale item in a reward track screen (' + catId + '): no cost, purchasable now, not Owned', { key: 'tr' + ix, conf: 'inferred (medium)' });
        else ignored.push(label + ' (reward track): not claimable yet: ' + (why.join('; ') || 'blocked'));
      }
      if (it.attention) add(blocked ? 'block' : 'new', 'Bungie flags ' + label + ' for attention' + (blocked ? ' but it\'s blocked (' + why.join('; ') + ')' : ' (inferred: the flag\'s meaning is not documented)'), 'sale augments: NexusAttention', { key: 'na' + ix, conf: 'inferred (meaning of the flag)' });
      if (it.isNew) newCount++;
      for (const n of names) if (!['RewardAvailable', 'Free', 'NexusAttention', 'New', 'Locked', 'Ineligible'].includes(n)) ignored.push(label + ': ' + n + ' (presentation only)');
      // services = the vendor's display categories (Materials Exchange, Focused Decoding...): tracked separately
      const svc = it.cat || 'For sale';
      const sv = services.get(svc) || { name: svc, items: 0, canGet: 0, blocked: 0, ready: 0, cold: 0, needs: new Set(), noneOf: new Set(), uses: new Set() };
      sv.items++; if (blocked) sv.blocked++; else sv.canGet++;
      if (!blocked && (it.exchange || claimItem(it))) sv.ready++;
      // blocked only because it costs something you hold none of (cosmetic tokens and the like): not a shortfall worth listing
      const cold = blocked && !why.length && short.length && short.every(x => !x.have);
      if (cold){ sv.cold++; short.forEach(x => sv.noneOf.add(x.h)); sv.coldNeeds = (sv.coldNeeds || new Set()); short.forEach(x => sv.coldNeeds.add('need ' + x.q.toLocaleString() + ' ' + nameOf(x.h) + ', you have 0')); }
      else if (blocked) (short.length ? short.map(x => 'need ' + x.q.toLocaleString() + ' ' + nameOf(x.h) + ', you have ' + x.have.toLocaleString()) : why).forEach(w => sv.needs.add(w));
      vendorCur.forEach(c => sv.uses.add(c.h));
      services.set(svc, sv);
      if (it.exchange) for (const c of vendorCur){
        if (!c.have) continue;
        const sk = svc + '|' + c.h;
        const e = spend.get(sk) || { h: c.h, svc, have: c.have, ok: 0, blocked: 0, why: new Set(), multi: 0 };
        if (!blocked){ e.ok++; if (costs.length > 1) e.multi++; } else { e.blocked++; (short.length ? short.map(x => 'need ' + x.q.toLocaleString() + ' ' + nameOf(x.h) + ', you have ' + x.have.toLocaleString()) : why).forEach(w => e.why.add(w)); }
        spend.set(sk, e);
      }
    }
    const multiSvc = services.size > 1;
    for (const e of spend.values()){
      const n = nameOf(e.h), cnt = e.have.toLocaleString() + ' ' + plural(e.have, n), pre = multiSvc ? e.svc + ': ' : '';
      // app advisories (not a game glow): owning a currency or affording an exchange does not make the game pulse
      if (e.ok) add('advice', pre + 'you can spend ' + cnt + ' here (' + e.ok + ' exchange' + (e.ok > 1 ? 's' : '') + ' you can afford)', 'sale costs + your balance (app advisory)', { key: 'sp' + e.svc + '|' + e.h, scope: 'account', cur: e.h, svc: e.svc, conf: 'advisory' });
      else add('block', pre + 'you hold ' + cnt + ' but can\'t use it: ' + [...e.why].slice(0, 3).join('; '), 'sale costs + sale status (app advisory)', { key: 'sp' + e.svc + '|' + e.h, scope: 'account', cur: e.h, svc: e.svc, conf: 'advisory' });
    }
    for (const r of reasons) if (/^you /.test(r.t)) r.t = r.t[0].toUpperCase() + r.t.slice(1);
    if (newCount) add('new', newCount + ' new item' + (newCount > 1 ? 's' : '') + ' in stock: ' + items.filter(i => i.isNew).slice(0, 4).map(i => i.n).join(', ') + (newCount > 4 ? '…' : ''), 'sale augments: New', { key: 'new' });
    // one or two missing currencies (an Exotic Cipher for Focused Decoding) are a real requirement worth naming;
    // many different ones (a token per ornament) are cosmetic stock: summarised in one line instead
    for (const x of services.values()) if (x.noneOf.size && x.noneOf.size <= 2){ (x.coldNeeds || []).forEach(w => x.needs.add(w)); x.noneOf.clear(); x.cold = 0; }
    const svcList = [...services.values()].map(x => ({ name: x.name, items: x.items, canGet: x.canGet, blocked: x.blocked, ready: x.ready, cold: x.cold,
      needs: [...x.needs].slice(0, 4).concat(x.noneOf.size && x.needs.size < 4 ? ['uses ' + x.noneOf.size + ' currenc' + (x.noneOf.size > 1 ? 'ies' : 'y') + ' you hold none of'] : []), uses: [...x.uses],
      // closed = nothing open and every block is a currency you hold none of; shown last and quietly, never amber
      status: x.ready ? 'ready' : x.canGet ? 'open' : x.cold === x.blocked ? 'closed' : 'blocked' }));
    const quests = items.filter(i => /quest|bount/i.test(i.cat || '') && !(i.aug & 128) && !i.blocked).length;
    return { reasons, ignored, items, missing, services: svcList,
      rank: hasRank ? { level, levelCap, atCap, src: rSrc, resets: val('currentResetCount'), progressionHash: tr.hash || null, hashSource: tr.hashSrc, factionHash: tr.faction || null,
        states: Array.isArray(rStates) ? rStates.slice() : null, toNext: val('progressToNextLevel'), nextAt: val('nextLevelAt') } : null,
      track: { hash: tr.hash || null, hashSource: tr.hashSrc, factionHash: tr.faction || null, found: hasRank },
      counts: { rewards: rewards + items.filter(i => claimItem(i)).length, claimable: claimable + items.filter(i => claimItem(i) && !i.blocked).length,
      blocked: blockedR + items.filter(i => (i.reward || i.free || i.attention) && i.blocked).length, newStock: newCount, exchanges: [...spend.values()].reduce((a, e) => a + e.ok, 0),
      blockedBuys: items.filter(i => i.blocked).length, purchasable: items.filter(i => !i.blocked && !(i.aug & 128)).length, quests } };
  }

  /* ---------- Xûr ---------- */
  const RESET_H = 17;
  // Fri 17:00 UTC to Tue 17:00 UTC (published weekly schedule). Bungie lists his shop all week, so being in the data
  // doesn't mean he's there. Live data can still say no: enabled === false. nextRefreshDate is his stock refresh, not his departure.
  function xurStatus(vc, now){
    now = now || Date.now();
    const n = new Date(now), d = new Date(Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate(), RESET_H));
    let add = (5 - d.getUTCDay() + 7) % 7; if (add === 0 && d.getTime() <= now) add = 7; d.setUTCDate(d.getUTCDate() + add);
    const nextFri = d.getTime(), lastFri = nextFri - 7 * 864e5;
    const inWindow = now >= lastFri && now < lastFri + 4 * 864e5;
    const arrives = inWindow ? lastFri : nextFri, leaves = arrives + 4 * 864e5;
    if (vc && vc.enabled === false) return { here: false, src: 'live: vendor disabled', arrives, leaves, inWindow };
    return { here: inWindow, src: inWindow ? 'schedule (Fri 17:00 to Tue 17:00 UTC)' + (vc && vc.canPurchase === false ? '; Bungie says purchases are off' : '') : 'schedule', arrives, leaves, inWindow, canPurchase: vc ? vc.canPurchase !== false : null };
  }

  /* ---------- the whole Tower ---------- */
  // raw: [{ vh, name, def, vc, sales, catOf, salesKnown, mapIcon, visible }]   ctx: { nameOf, have, now }
  function buildTower(raw, ctx){
    ctx = Object.assign({ now: Date.now() }, ctx);
    for (const v of raw){ const idn = identify(v.vh, v.name); v.idn = idn; v.group = idn.id ? idn.id.key : 'v' + v.vh; }
    const common = commonSet(raw);
    // pins: a vendor with its own map icon, or one the registry knows by hash
    // subOnly = a vendor with no location (hidden reward tracks and sub screens): never a pin, only folded into one
    let pins = raw.filter(v => !v.subOnly && v.visible !== false && (v.mapIcon || (v.idn.id && v.idn.by === 'hash')));
    // one marker per vendor: two answers for the same registry vendor (hash and name match) keep the hash one, and an
    // unregistered screen with its own map icon whose name points at a registry vendor on the map ("Xûr's Strange Gear
    // Offers") is folded into that vendor below instead of becoming a second, misplaced pin on the map edge
    const regKeys = new Set(pins.filter(p => p.idn.id).map(p => p.idn.id.key));
    const byHashKeys = new Set(pins.filter(p => p.idn.id && p.idn.by === 'hash').map(p => p.idn.id.key));
    const nameHit = v => {
      const r = VENDORS.find(r => regKeys.has(r.key) && (r.re.test(v.name) || lastWord(r.name).test(v.name))); if (r) return r;
      const k = KEYWORDS.find(([re]) => re.test(v.name));
      return k && regKeys.has(k[1]) ? VENDORS.find(r => r.key === k[1]) : null;
    };
    const folded = [];
    pins = pins.filter(v => {
      if (v.idn.id && v.idn.by === 'name' && byHashKeys.has(v.idn.id.key)){ folded.push({ vh: v.vh, name: v.name, into: v.idn.id.name, why: 'same vendor as a hash match' }); v.idn = { id: null, by: '' }; return false; }
      if (!v.idn.id){ const r = nameHit(v); if (r){ folded.push({ vh: v.vh, name: v.name, into: r.name, why: 'name points at ' + r.name }); return false; } }
      return true;
    });
    const pinByKey = new Map(pins.filter(p => p.idn.id).map(p => [p.idn.id.key, p]));
    // a currency that only one pin charges belongs to that pin (verified from live sale data, not names)
    const curOwner = new Map();
    for (const p of pins) for (const s of Object.values(p.sales || {})) for (const c of s.costs || []) if (c.quantity > 0 && !common.has(c.itemHash)){ const o = curOwner.get(c.itemHash) || new Set(); o.add(p); curOwner.set(c.itemHash, o); }
    const grouping = [], unmapped = [];
    for (const c of raw){
      if (pins.includes(c)) continue;
      const text = c.name + ' ' + Object.values(c.catOf || {}).join(' ');
      let parent = null, why = '', conf = '';
      // Task 03C: verified manifest relationships first. Same faction (DestinyVendorDefinition.factionHash, also listed
      // in DestinyFactionDefinition.vendors), then the same reputation track, then the name, a currency, a keyword.
      const fh = c.def && c.def.factionHash;
      if (fh){
        const p = pins.find(p => p.def && p.def.factionHash === fh);
        const listed = ctx.factionDefs && ctx.factionDefs[fh] && (ctx.factionDefs[fh].vendors || []).some(x => +x.vendorHash === +c.vh);
        if (p){ parent = p; why = 'same faction as ' + p.name + ' in the manifest (' + fh + (listed ? ', listed in its vendors' : '') + ')'; conf = 'high'; }
      }
      if (!parent){
        const named = pins.find(p => p.idn.id && (p.idn.id.re.test(c.name) || lastWord(p.name).test(c.name)));
        if (named){ parent = named; why = 'its name mentions ' + named.name; conf = 'high'; }
      }
      const ch = progressionOf(c, ctx).hash;
      if (!parent && ch){
        const p = pins.find(p => progressionOf(p, ctx).hash === ch);
        if (p){ parent = p; why = 'same reputation track as ' + p.name; conf = 'high'; }
      }
      if (!parent){
        const curs = new Set(Object.values(c.sales || {}).flatMap(s => (s.costs || []).filter(x => x.quantity > 0 && !common.has(x.itemHash)).map(x => x.itemHash)));
        const owners = new Set([...curs].flatMap(h => [...(curOwner.get(h) || [])]));
        if (curs.size && owners.size === 1 && [...curs].every(h => curOwner.has(h))){ parent = [...owners][0]; why = 'it charges a currency only ' + parent.name + ' uses'; conf = 'medium'; }
      }
      if (!parent){
        const hit = KEYWORDS.find(([re]) => re.test(text));
        if (hit && !(AMBIGUOUS.test(text) && !hit[0].test(c.name)) && pinByKey.get(hit[1])){ parent = pinByKey.get(hit[1]); why = 'keyword "' + (text.match(hit[0]) || [''])[0] + '"'; conf = 'medium'; }
      }
      const a = analyzeVendor(c, Object.assign({}, ctx, { common }));
      if (!parent){
        if (c.subOnly){ if (a.reasons.length) unmapped.push({ vh: c.vh, name: c.name, items: a.items.length, reasons: a.reasons.map(r => r.t), why: 'no location and no verified link to a Tower vendor' }); continue; }
        if (a.items.length || a.reasons.length) unmapped.push({ vh: c.vh, name: c.name, items: a.items.length, reasons: a.reasons.map(r => r.t), why: AMBIGUOUS.test(text) ? 'only ambiguous words (' + (text.match(AMBIGUOUS) || [''])[0] + '), not attached to any vendor' : 'no verified link to a map vendor' });
        continue;
      }
      grouping.push({ child: c.vh, childName: c.name, parent: parent.vh, parentName: parent.name, why, conf });
      (parent.subs = parent.subs || []).push({ vh: c.vh, name: c.name, a, why, conf, vcEnabled: c.vc ? c.vc.enabled : undefined });
    }
    const out = pins.map(p => {
      const a = analyzeVendor(p, Object.assign({}, ctx, { common }));
      const items = a.items.slice(), reasons = a.reasons.slice(), ignored = a.ignored.slice(), missing = a.missing.slice();
      const services = a.services.slice();
      const counts = Object.assign({}, a.counts);
      const partial = [];
      for (const s of p.subs || []){
        for (const it of s.a.items){ it.cat = s.name + (it.cat && it.cat !== s.name ? ' · ' + it.cat : ''); items.push(it); }
        // a sub screen with incomplete data: the vendor is still classified from what is known, but says it is partial
        for (const m of s.a.missing) partial.push(s.name + ': ' + m);
        // a screen Bungie marks disabled is not open to the player: its stock is listed, its signals never light the pin
        if (s.vcEnabled === false){ for (const r of s.a.reasons) ignored.push(s.name + ' is disabled in Bungie\'s answer, signal not used: ' + r.t); ignored.push(...s.a.ignored.map(x => s.name + ': ' + x)); continue; }
        for (const r of s.a.reasons){
          // the same exchange can show on the pin and on its sub screen: one reason per currency or reward key
          if (reasons.some(x => x.key === r.key && /^sp|^rank/.test(r.key))) continue;
          const t = r.t + ' (' + s.name + ')';
          if (reasons.some(x => x.t === t || x.t === r.t)) continue;   // never the same message twice
          reasons.push(Object.assign({}, r, { t, key: r.key + '@' + s.vh, sub: s.name, conf: r.conf + ', grouped: ' + s.conf }));
        }
        for (const x of s.a.services) services.push(Object.assign({}, x, { name: x.name === 'For sale' ? s.name : s.name + ' · ' + x.name }));
        ignored.push(...s.a.ignored.map(x => s.name + ': ' + x));
        for (const k in counts) counts[k] += s.a.counts[k] || 0;
      }
      const idn = p.idn.id;
      // inferred: engrams waiting in this character's Engrams bucket are Master Rahool's job in game
      if (idn && idn.key === 'rahool' && ctx.engrams > 0) reasons.push({ k: 'new', t: 'You hold ' + ctx.engrams + ' engram' + (ctx.engrams > 1 ? 's' : '') + ' Master Rahool can decrypt', src: 'your Engrams bucket (character inventory)', key: 'engrams', scope: 'character', conf: 'inferred (medium)' });
      // Xûr: the schedule, and the live answer. A disabled registry screen does not make him away when a live screen of
      // his (folded in by name, e.g. "Xûr's Strange Gear Offers") is enabled: that is the one the game uses now.
      let xur = idn && idn.key === 'xur' ? xurStatus(p.vc, ctx.now) : null;
      if (xur && !xur.here && xur.inWindow && /live/.test(xur.src)){
        const liveSub = (p.subs || []).find(s => /x[uû]r/i.test(s.name) && s.vcEnabled !== false && s.a.items.length);
        if (liveSub) xur = Object.assign({}, xur, { here: true, src: 'schedule; live: ' + liveSub.name + ' is enabled (the registry screen is not)' });
      }
      // Being here, selling items or taking currencies is never a notification. Task 03C: his rank (Xûr Rank, through
      // the manifest faction) and his Rank Rewards screen are checked like any other vendor. When none of the supported
      // signals is present, what the game uses for his pulse is not known: insufficient evidence, shown neutral, never
      // animated. Nothing here claims which unexposed state it is.
      const insufficient = !!(xur && xur.here && items.length && !reasons.some(r => r.k === 'action' || r.k === 'new'));
      if (insufficient){
        const rr = items.filter(i => i.rankReward);
        ignored.push('Xûr is here with ' + items.length + ' item' + (items.length > 1 ? 's' : '') + '. Checked: rank reward states (' + (a.rank ? a.rank.src : 'no rank track in this read') + '), Rank Rewards screen (' +
          (rr.length ? rr.length + ' item' + (rr.length > 1 ? 's' : '') + ', none claimable now' : 'no items') + '), RewardAvailable, Free, New, NexusAttention: none present. If the game pulses him, the cause is not in Bungie\'s answer (not proven which state it is; insufficient evidence, no pulse).');
      }
      let state;
      const complete = !missing.length;
      // Director first (confirmed, then inferred); the app's advisories never outrank or imitate a game notification
      if (xur && !xur.here) state = 'away';
      else if (reasons.some(r => r.k === 'action')) state = 'action';
      else if (reasons.some(r => r.k === 'new')) state = 'new';
      else if (reasons.some(r => r.k === 'block' || r.k === 'advice')) state = 'block';
      else if (!complete) state = 'unknown';
      else state = 'idle';
      const order = { action: 0, new: 1, block: 2, advice: 3 };
      reasons.sort((x, y) => order[x.k] - order[y.k]);
      const status = state === 'away' ? 'Not at the Tower now' : state === 'unknown' ? 'Vendor status unavailable: Bungie didn\'t send ' + missing.join(', ')
        : state === 'idle' ? (insufficient ? 'Here this weekend. No notification signal from Bungie (insufficient evidence for his in-game pulse)' : 'No notification signal from Bungie')
        : state === 'block' && insufficient ? 'Here this weekend; only the page\'s own advisories (insufficient evidence for his in-game pulse)' : '';
      // confidence: high when every reason comes straight from an API field and grouping was by hash, name or rep track
      const conf = state === 'unknown' ? 'low' : state === 'new' && reasons.filter(r => r.k === 'new').every(r => /low/.test(r.conf)) ? 'low'
        : (state === 'idle' && ignored.length && !items.length) ? 'medium' : state === 'new' || reasons.some(r => /inferred|medium/.test(r.conf)) || (p.idn.by === 'name') ? 'medium' : 'high';
      // independent classifications (vendor intelligence), apart from the Director tier
      const has = k => reasons.filter(r => r.k === k).map(r => r.t);
      const classes = {
        availability: xur ? (xur.here ? 'here' : 'away') + ' (' + xur.src + ')' : p.vc ? (p.vc.enabled === false ? 'disabled in the vendor answer' : 'available') : 'unknown (no vendor component)',
        claimableRewards: counts.claimable, engrams: idn && idn.key === 'rahool' ? (ctx.engrams || 0) : null,
        reputation: a.rank ? { level: a.rank.level, cap: a.rank.levelCap, atCap: a.rank.atCap, resets: a.rank.resets, source: a.rank.src } : null,
        exchanges: counts.exchanges, purchasable: counts.purchasable || 0, blockedPurchases: counts.blockedBuys || 0, newStock: counts.newStock, quests: counts.quests || 0,
        director: { tier: insufficient && (state === 'idle' || state === 'block') ? 'insufficient evidence' : { action: 'confirmed', new: 'inferred', block: 'none', idle: 'none', away: 'unavailable', unknown: 'unknown' }[state], why: has('action').concat(has('new')) },
        advisory: has('block').concat(has('advice')), data: missing.length ? 'incomplete: ' + missing.join(', ') : partial.length ? 'partial: ' + partial.join(', ') : 'complete',
        track: a.track
      };
      return { vh: p.vh, key: idn ? idn.key : '', name: p.name, role: idn ? idn.role : '', idBy: p.idn.by || 'map icon', def: p.def, vc: p.vc, mapIcon: p.mapIcon, icon: p.icon, where: p.where,
        defaultPos: idn ? idn.pos : null, posAt: idn ? idn.at : '', state, status, reasons, ignored, items, missing, partial, rank: a.rank, services, counts, xur, conf, subs: (p.subs || []).map(s => ({ vh: s.vh, name: s.name, why: s.why, conf: s.conf })),
        classes, advisory: reasons.some(r => r.k === 'block' || r.k === 'advice'), glow: state === 'action' || state === 'new', at: ctx.now };
    });
    return { vendors: out, grouping, unmapped, folded, common: [...common] };
  }

  /* ---------- notification lifecycle ---------- */
  // Every read is classified from scratch, so a notification stops as soon as Bungie's data no longer supports it and
  // starts when it does. transitions() says what changed between two reads of the same character, per vendor, in words.
  // CLEARED = what a cleared reason means when the next read confirms it; anything not confirmed says so instead.
  const CLEARED = { rank: 'rank reward claimed', rr: 'rank reward claimed', cap: 'rank reset (below the cap now)', engrams: 'engrams decrypted or moved', fr: 'free item collected', rw: 'reward claimed',
    tr: 'track reward collected', new: 'new items seen or gone from stock', na: 'Bungie\'s attention flag cleared' };
  const NOT_CONFIRMED = 'no longer in Bungie\'s data (not confirmed as claimed)';
  const kindOf = key => (/^(rank|cap|engrams|fr|rw|rr|tr|new|na)/.exec(key || '') || [''])[0];
  // Task 03C: a read is evidence only when Bungie sent everything for this vendor (no missing component or stock list)
  const evidenceOf = v => !!v && !(v.missing || []).length && v.state !== 'unknown' && !v.stale;
  // why one reason is gone, from what the next read actually shows (never "claimed" or "reset" without data)
  function clearedWhy(r, o, v){
    const kind = kindOf(r.key);
    const m = /^(rw|fr|rr|tr|na)(\d+)(?:@(\d+))?/.exec(r.key || '');
    if (m){
      const vh = m[3] || v.vh, it = (v.items || []).find(i => String(i.vh) === String(vh) && String(i.ix) === m[2]);
      if (!it) return { why: 'gone from the stock list (not confirmed as claimed)', confirmed: false };
      if (it.aug & AUG_TAKEN) return { why: CLEARED[kind] + ' (Bungie now shows it ' + (it.aug & 128 ? 'Owned' : 'Complete') + ')', confirmed: true };
      if (kind === 'na' && !(it.aug & 512)) return { why: CLEARED.na, confirmed: true };
      if (it.blocked) return { why: 'no longer claimable: ' + (it.why.join('; ') || 'blocked'), confirmed: true };
      return { why: NOT_CONFIRMED, confirmed: false };
    }
    const rep = v.classes && v.classes.reputation, orep = o.classes && o.classes.reputation;
    if (kind === 'rank') return rep && Array.isArray((v.rank || {}).states) ? { why: CLEARED.rank, confirmed: true } : { why: 'rank data missing in this read (not confirmed as claimed)', confirmed: false };
    if (kind === 'cap'){
      const more = rep && orep && rep.resets != null && orep.resets != null && rep.resets > orep.resets;
      const below = rep && rep.level != null && rep.cap > 0 && rep.level < rep.cap;
      return more || below ? { why: CLEARED.cap, confirmed: true } : { why: 'rank data missing in this read (reset not confirmed)', confirmed: false };
    }
    if (kind === 'engrams') return v.classes && v.classes.engrams === 0 ? { why: CLEARED.engrams, confirmed: true } : { why: NOT_CONFIRMED, confirmed: false };
    if (kind === 'new') return { why: CLEARED.new, confirmed: true };
    return { why: NOT_CONFIRMED, confirmed: false };
  }
  function transitions(prev, next){
    const out = [], before = new Map(((prev && prev.vendors) || []).map(v => [String(v.vh), v]));
    for (const v of (next && next.vendors) || []){
      const o = before.get(String(v.vh)); if (!o) continue;
      const dir = x => x.reasons.filter(r => r.k === 'action' || r.k === 'new');
      const ok = new Set(dir(o).map(r => r.key)), nk = new Set(dir(v).map(r => r.key));
      const cleared = dir(o).filter(r => !nk.has(r.key)), added = dir(v).filter(r => !ok.has(r.key));
      // incomplete next read: nothing is reported as cleared; the vendor is "unverified" until a complete read
      if (!evidenceOf(v)){
        if (cleared.length || o.glow !== v.glow) out.push({ vh: v.vh, name: v.name, change: 'unverified', from: o.state, to: v.state, cleared: [], added: added.map(r => ({ key: r.key, text: r.t })),
          unverified: cleared.map(r => ({ key: r.key, text: r.t, why: 'Bungie\'s answer was incomplete for this vendor (' + ((v.missing || []).join(', ') || v.state) + ')' })), resetConfirmed: false });
        continue;
      }
      const rep = v.classes && v.classes.reputation, orep = o.classes && o.classes.reputation;
      const resetSeen = !!(rep && orep && rep.level != null && orep.level != null &&
        ((rep.resets != null && orep.resets != null && rep.resets > orep.resets) || (orep.atCap && !rep.atCap && rep.cap > 0)));
      if (!cleared.length && !added.length && o.glow === v.glow && !resetSeen) continue;
      out.push({ vh: v.vh, name: v.name, change: o.glow && !v.glow ? 'stopped' : !o.glow && v.glow ? 'started' : 'changed', from: o.state, to: v.state,
        cleared: cleared.map(r => Object.assign({ key: r.key, text: r.t }, clearedWhy(r, o, v))), added: added.map(r => ({ key: r.key, text: r.t })),
        resetConfirmed: resetSeen });
    }
    return out;
  }
  // Answers can arrive out of order (a slow read, a retry): never draw one that Bungie minted before the one shown, so an
  // older answer cannot bring back a notification a newer one cleared. Missing timestamps: accepted (nothing to compare).
  function newerRead(shownMinted, nextMinted){
    const a = Date.parse(shownMinted || '') || 0, b = Date.parse(nextMinted || '') || 0;
    return !a || !b || b >= a;
  }
  // Task 03C: the full check before a read replaces the one on screen.
  // shown / next: { seq, owner, cid, profile, vendors } (profile and vendors = Bungie's responseMintedTimestamp, may be
  // missing). current: { owner, cid } = what the page shows now. Rules, in order:
  //   another account or character than the one in view → rejected (its answer belongs to nobody on screen)
  //   nothing shown yet, or shown for another account or character → accepted
  //   a request started before the shown one (lower seq) → rejected
  //   either timestamp (profile or vendors) older than the shown one → rejected
  //   a timestamp missing on one side → accepted on request order alone (valid untimestamped answers still draw)
  function acceptRead(shown, next, current){
    if (!next) return { ok: false, why: 'no answer' };
    if (current && ((current.owner != null && next.owner != null && String(current.owner) !== String(next.owner)) || (current.cid != null && String(current.cid) !== String(next.cid))))
      return { ok: false, why: 'answer for another account or character than the one in view' };
    if (!shown || String(shown.owner) !== String(next.owner) || String(shown.cid) !== String(next.cid)) return { ok: true, why: 'first read for this account and character' };
    if (shown.seq != null && next.seq != null && next.seq < shown.seq) return { ok: false, why: 'request started before the read on screen' };
    for (const k of ['profile', 'vendors']){
      const a = Date.parse(shown[k] || '') || 0, b = Date.parse(next[k] || '') || 0;
      if (a && b && b < a) return { ok: false, why: k + ' answer minted before the one on screen' };
    }
    const timed = ['profile', 'vendors'].some(k => Date.parse(shown[k] || '') && Date.parse(next[k] || ''));
    return { ok: true, why: timed ? 'newer or same Bungie timestamp' : 'no timestamp to compare: newer request' };
  }

  /* ---------- sanitized diagnostics ---------- */
  // No tokens, keys, membership or character ids, Bungie names, item instance ids or currency balances: only public game
  // hashes, counts, decoded flags and "enough / not enough" per cost. Task 03C (v 2): the resolved rank track and where it
  // came from, display category identifiers, apiPurchasable, Bungie's response timestamps (not identifiers), and an
  // observation slot per vendor so a before and an after read can be paired with what the game showed.
  const SIGNALS = ['rank reward states (Earned + ClaimAllowed)', 'Rank Rewards screen (category.rank_rewards_seasonal) item purchasable now', 'reward track screen free item purchasable now (inferred)',
    'RewardAvailable without Owned / Complete', 'Free without Owned / Complete', 'New', 'NexusAttention (inferred)', 'rank at its cap (inferred)', 'engrams in the Engrams bucket for Rahool (inferred)'];
  function diagnostics(tower, meta){
    meta = meta || {};
    return { kind: 'd2rc-tower-diagnostics', v: 2, at: new Date(meta.at || Date.now()).toISOString(), manifest: meta.manifest || '', character: meta.characterClass || '',
      currencySource: meta.currencySource || '',
      refreshedAt: meta.at ? new Date(meta.at).toISOString() : '', resetPassed: !!meta.resetPassed, components: meta.components || '',
      minted: { profile: meta.profileMinted || '', vendors: meta.vendorsMinted || '' }, label: meta.label || '', signalsChecked: SIGNALS,
      howTo: 'Same character, same moment: copy this, note in game which vendors pulse (observation: pulsing / not pulsing), do one thing in game (claim, buy, decrypt), refresh, copy again, then compare.',
      vendors: tower.vendors.map(v => ({ vendor: v.name, hash: v.vh, identifiedBy: v.idBy, mapSpot: v.posAt || 'none', state: v.state, glow: v.glow, director: v.classes ? v.classes.director : null, advisory: v.classes ? v.classes.advisory : [], classes: v.classes || null, confidence: v.conf,
        observation: (meta.observed && meta.observed[v.vh]) || '',
        enabled: v.vc ? v.vc.enabled : null, canPurchase: v.vc ? v.vc.canPurchase : null, locationIndex: v.vc ? v.vc.vendorLocationIndex : null, factionHash: (v.def && v.def.factionHash) || null,
        rank: v.rank ? { level: v.rank.level, levelCap: v.rank.levelCap, atCap: v.rank.atCap, resets: v.rank.resets, toNext: v.rank.toNext, nextAt: v.rank.nextAt, source: v.rank.src, progressionHash: v.rank.progressionHash, trackFrom: v.rank.hashSource,
          rewardItemStates: (v.rank.states || []).map(s => ({ raw: s, decoded: decodeReward(s) })) }
          : v.classes && v.classes.track && v.classes.track.hash ? { progressionHash: v.classes.track.hash, trackFrom: v.classes.track.hashSource, source: 'not in this read', rewardItemStates: [] } : null,
        subVendors: v.subs, services: v.services, reasons: v.reasons.map(r => ({ kind: r.k, text: r.t, signal: r.src, scope: r.scope, confidence: r.conf })), ignored: v.ignored.slice(0, 60), missing: v.missing, partial: v.partial || [],
        xur: v.xur ? { here: v.xur.here, source: v.xur.src } : undefined,
        items: v.items.map(i => ({ item: i.n, hash: i.h, index: i.ix, screen: i.vh, augments: i.aug, augmentsDecoded: i.augNames, saleStatus: i.ss, saleStatusDecoded: i.saleNames, failureCodes: i.failN || 0, failures: i.fails || [], lockedUnlocks: i.locks || 0, blocked: i.blocked,
          apiPurchasable: i.apiPurchasable == null ? null : !!i.apiPurchasable, claim: i.rankReward ? 'rank reward' : i.trackReward ? 'track reward' : i.reward ? 'reward' : i.free ? 'free' : '',
          costs: i.costs.map(c => ({ hash: c.h, qty: c.q, enough: c.have >= c.q, common: c.common })), category: i.cat, categoryId: i.catId || '' })) })),
      unmapped: tower.unmapped, grouping: tower.grouping, folded: tower.folded || [], commonCurrencies: tower.common };
  }
  // Two sanitized reports (before and after one in-game action) → what changed per vendor, in Bungie's own fields.
  function diagnosticsDiff(before, after){
    const out = [], A = new Map(((before && before.vendors) || []).map(v => [String(v.hash), v]));
    const itemKey = i => i.screen + ':' + i.index + ':' + i.hash;
    for (const b of (after && after.vendors) || []){
      const a = A.get(String(b.hash)); if (!a) { out.push({ vendor: b.vendor, hash: b.hash, change: 'only in the after read' }); continue; }
      const d = { vendor: b.vendor, hash: b.hash, state: a.state === b.state ? undefined : a.state + ' → ' + b.state, observation: a.observation !== b.observation ? (a.observation || '?') + ' → ' + (b.observation || '?') : undefined, items: [], reasons: {} };
      const ra = new Set(a.reasons.map(r => r.text)), rb = new Set(b.reasons.map(r => r.text));
      d.reasons = { gone: [...ra].filter(x => !rb.has(x)), added: [...rb].filter(x => !ra.has(x)) };
      const ia = new Map(a.items.map(i => [itemKey(i), i]));
      for (const i of b.items){
        const o = ia.get(itemKey(i)); ia.delete(itemKey(i));
        if (!o){ d.items.push({ item: i.item, hash: i.hash, change: 'added', augments: i.augmentsDecoded, saleStatus: i.saleStatusDecoded }); continue; }
        if (o.augments !== i.augments || o.saleStatus !== i.saleStatus || o.failureCodes !== i.failureCodes || o.blocked !== i.blocked || o.apiPurchasable !== i.apiPurchasable)
          d.items.push({ item: i.item, hash: i.hash, change: 'flags', augments: o.augmentsDecoded.join('+') + ' → ' + i.augmentsDecoded.join('+'), saleStatus: o.saleStatusDecoded.join('+') + ' → ' + i.saleStatusDecoded.join('+'), failures: o.failureCodes + ' → ' + i.failureCodes, blocked: o.blocked + ' → ' + i.blocked });
      }
      for (const o of ia.values()) d.items.push({ item: o.item, hash: o.hash, change: 'removed' });
      const rk = x => x.rank ? [x.rank.level, x.rank.resets, x.rank.toNext, (x.rank.rewardItemStates || []).map(s => s.raw).join(',')].join('|') : '';
      if (rk(a) !== rk(b)) d.rank = { before: a.rank, after: b.rank };
      if (d.state || d.observation || d.items.length || d.reasons.gone.length || d.reasons.added.length || d.rank) out.push(d);
    }
    return { kind: 'd2rc-tower-diagnostics-diff', v: 1, before: { at: before && before.at, minted: before && before.minted, label: before && before.label }, after: { at: after && after.at, minted: after && after.minted, label: after && after.label },
      sameCharacter: !!(before && after && before.character === after.character), vendors: out };
  }
  // Calibration: what you saw in game vs what the page decided, per vendor, with the evidence behind the page's call.
  // observed[vh] = 'green' | 'amber' | 'cyan' | 'none' | 'unsure' (older 'glow' / 'noglow' still accepted).
  // rendered[vh] (optional) = the indicator the page actually drew, read from the DOM: a classification defect is the
  // engine choosing the wrong state; a rendering defect is the right state drawn as the wrong indicator.
  // block = the app's advisory: drawn as a small static badge, never a halo, ring or pulse
  const INDICATOR = { action: 'green', block: 'advisory', new: 'cyan', idle: 'none', away: 'none', unknown: 'unknown' };
  // what pulses on the map, and what the game's Director can show: a pulse or nothing
  const PULSES = { green: true, cyan: true };
  // Which indicators pulse on the map. Green and cyan stand for game style signals; amber is the app's own "blocked"
  // note (never claimed to be a game glow): it pulses gently, without the rays, so it reads differently. Neutral, away,
  // unknown and stale never move.
  const MOTION = { green: 'director', cyan: 'director', advisory: 'static', none: 'static', unknown: 'static' };
  const IND_TXT = { green: 'pulse (confirmed)', cyan: 'pulse (inferred)', advisory: 'app advisory, no pulse', none: 'no pulse', unknown: 'unknown (dashed)', pulse: 'pulsing', amber: 'amber (old report)' };
  // observed[vh]: 'pulse' | 'none' | 'unsure' (older reports: 'green' / 'amber' / 'cyan' / 'glow' = pulse, 'noglow' = none).
  // The game shows a pulse or nothing; the page's advisory badge is not a game signal, so it counts as no pulse.
  function calibrate(tower, observed, rendered, have, meta){
    const rows = [];
    const pulseOf = x => x === 'pulse' || x === 'glow' || !!PULSES[x] || x === 'amber';
    for (const [vh, raw] of Object.entries(observed || {})){
      const v = tower.vendors.find(x => String(x.vh) === String(vh)); if (!v || !raw || raw === 'unsure') continue;
      const inGame = raw === 'noglow' || raw === 'none' ? 'none' : 'pulse';
      const site = INDICATOR[v.state] || 'unknown', drawn = rendered && rendered[vh] ? rendered[vh] : site;
      const sitePulse = pulseOf(site), drawnPulse = pulseOf(drawn), gamePulse = inGame === 'pulse';
      const curs = [...new Set(v.items.flatMap(i => i.costs.filter(c => !c.common).map(c => c.h)))];
      const row = { vendor: v.name, hash: v.vh, mapSpot: v.posAt || 'none', observed: inGame === 'pulse' ? 'pulsing' : 'not pulsing', classification: (v.classes && v.classes.director.tier) || v.state,
        app: IND_TXT[site], drawn: IND_TXT[drawn] || drawn, state: v.state, confidence: v.conf,
        inference: v.reasons.filter(r => /inferred/.test(r.conf || '')).map(r => r.t + ' [' + r.conf + ']'),
        reason: v.reasons.length ? v.reasons.map(r => r.t).join('; ') : v.status,
        fields: v.reasons.map(r => r.src), evidence: v.reasons.map(r => r.src + (r.conf && r.conf !== 'api' ? ' (' + r.conf + ')' : '')),
        advisory: v.classes ? v.classes.advisory : [], classes: v.classes || null,
        currencies: curs.filter(h => (have || {})[h] > 0).map(h => ({ hash: h, held: true })),
        rewards: v.counts ? { rankOrFree: v.counts.rewards, claimable: v.counts.claimable, blocked: v.counts.blocked } : null,
        missingRequirements: [...new Set((v.services || []).filter(x => x.status === 'blocked').flatMap(x => x.needs))].slice(0, 6),
        missingData: v.missing, character: (meta && meta.characterClass) || '', refreshedAt: meta && meta.at ? new Date(meta.at).toISOString() : '',
        match: gamePulse === sitePulse && sitePulse === drawnPulse && site !== 'unknown', defect: '' };
      if (site === 'unknown') row.defect = 'unknown: Bungie did not send enough to classify this vendor (' + (v.missing.join(', ') || v.status) + ')';
      else if (sitePulse !== drawnPulse) row.defect = 'rendering: the engine decided ' + IND_TXT[site] + ' but the pin is drawn as ' + (IND_TXT[drawn] || drawn);
      else if (gamePulse !== sitePulse){
        row.defect = 'classification';
        const guess = [];
        if (gamePulse){
          if (v.state === 'away') guess.push('The page thinks this vendor is away (' + (v.xur ? v.xur.src : 'unavailable') + ')');
          if (v.missing.length) guess.push('Bungie didn\'t send: ' + v.missing.join(', '));
          if (v.state === 'block') guess.push('The page only has its own advisory here (' + v.reasons.map(r => r.t).join('; ') + '), which is never shown as a pulse');
          const flagged = v.items.filter(i => i.augNames.some(n => !['Owned', 'OnSale'].includes(n)));
          if (flagged.length) guess.push('Item flags present but not treated as a pulse: ' + [...new Set(flagged.flatMap(i => i.augNames))].join(', '));
          const rr = v.items.filter(i => i.rankReward);
          if (rr.length) guess.push('Rank Rewards screen: ' + rr.length + ' item(s), none claimable now (' + [...new Set(rr.flatMap(i => i.why))].slice(0, 3).join('; ') + ')');
          if (v.classes && v.classes.track && v.classes.track.hash && !v.classes.track.found) guess.push('Rank track ' + v.classes.track.hash + ' (' + v.classes.track.hashSource + ') is not in this read: the rank reward states could not be checked');
          if (v.partial && v.partial.length) guess.push('Sub screens with incomplete data: ' + v.partial.join(', '));
          if (v.classes && v.classes.quests) guess.push(v.classes.quests + ' quest or bounty item(s) on offer: Bungie exposes no "seen" state for them');
          if (!guess.length) guess.push('No signal in the vendor data explains it: the game may use something the API doesn\'t expose (quest steps, bounties, seen state, a sub screen with no verified link). Check the unmapped sub screens.');
        } else {
          guess.push('The page pulses it because: ' + v.reasons.filter(r => r.k === 'action' || r.k === 'new').map(r => r.t + ' [' + r.src + (r.conf ? ', ' + r.conf : '') + ']').join('; '));
          guess.push('If the game shows nothing, this signal does not light the map in game. Note which one; an inferred rule can then be dropped.');
        }
        row.possibleReasons = guess;
      }
      rows.push(row);
    }
    return rows;
  }

  // engrams waiting to be decrypted: items in the character's Engrams bucket
  const ENGRAM_BUCKET = 375726501;
  function engramCount(profile, cid){ return (((((profile || {}).characterInventories || {}).data || {})[cid] || {}).items || []).filter(it => it.bucketHash === ENGRAM_BUCKET).reduce((a, it) => a + (it.quantity || 1), 0); }
  const api = { ZONES, inZone, LANDMARKS, MOTION, PULSES, transitions, newerRead, acceptRead, progressionOf, diagnosticsDiff, RANK_CAT, TRACK_CAT, SIGNALS, CLEARED, ENGRAM_BUCKET, engramCount, INDICATOR, AUG, SALE, REWARD, VENDORS, KEYWORDS, COMMON, decodeAugments, decodeSale, saleText, decodeReward, identify, balances, commonSet, analyzeVendor, xurStatus, buildTower, diagnostics, calibrate };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.TowerIntel = api;
})(typeof window !== 'undefined' ? window : globalThis);
