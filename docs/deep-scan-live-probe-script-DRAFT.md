# Deep Scan: exact read only probe script, revision 2 (DRAFT FOR REVIEW)

**NOT EXECUTED. Do not run.** The owner authorizes the exact revised script separately; this text is what would be run. Part of PR 88 (docs only). The script lives in this document, not in the repository's code, and nothing loads it. It requests no additional permissions: it uses the sign in the page already has.

Companion to `docs/deep-scan-live-probe-plan.md` and `docs/deep-scan-05g-artifact-loadout-risk.md`. **What the probe can and cannot show:** it reads response shapes and counts. It cannot prove what a native EquipLoadout, SnapshotLoadout or ClearLoadout does to the artifact; that needs a write, which is not authorized (see the correction plan, section 6).

## Changes in revision 2 (owner review, Dec 6 2026)

1. **Every asynchronous callback is awaited**, including the manifest step that reads the public file. An error inside a callback stops the run (it used to escape the handler).
2. **Any failure stops the run**, returned or thrown: throttling (codes 36, 37, 38, 51, 1672, a wait time, or throttle wording), HTTP 5xx, timeouts, any other Bungie error, a response that is not a plain object, a **malformed component**, a malformed manifest or static file. Nothing is retried. A component that is `private`, `disabled` or `missing` is not unsafe: it is recorded as such, the verdict for anything that depends on it is `unknown`, and the run continues. Remaining steps are listed as `notRun`.
3. **Output is bounded:** depth 3, at most 1,500 nodes, at most 25 listed property names per object, 40,000 characters in total. Over the limit, the output is withheld.
4. **Stronger redaction:** a property name is printed only if it is a name from the public API spec (an embedded list of 400 names, taken from the profile and account stats schemas). Any object with a key that is not on that list is a dictionary (account derived ids, hashes, names) and is only counted. String values are never printed, numbers only as `number` types, counts and a few fixed words. A final check requires every printed key to be a spec name or one of the script's own keys, and still scans the text for long digit runs, long hex runs, "bearer", `#1234`, the account id, `@` and `http`.
5. **Artifact outcomes are three, not two:** `present` (a loadout entry matches an item in the artifact bucket), `absent` (206 was read, the join with 102, 201 and 205 is complete, every entry was matched and none is the artifact) and `unknown` (everything else: 206 unavailable, any join component missing, disabled, private or malformed, or any entry whose instance cannot be matched to inventory or equipment). The count of unmatched entries is printed.
6. **A failed or unavailable component is `unknown`, never absent.** Each component is recorded with a status: `ok`, `disabled`, `private`, `missing` or `malformed`. A failed step leaves no verdict at all.
7. **Offline tests were expanded** (65 checks, below), including failures, malformed responses, redaction, unexpected paths and incomplete joins. A mutation check was run: removing the callback await, the dictionary guard, the complete-join rule, the 5xx check, the redirect rule or the malformed component stop each makes at least one test fail.

## What it does

Refuses to run unless the host is `https://localhost`, you are signed in, Allow In-Game Changes is off (`gameChangesOn()` false and `html.gc-ro` set), and the account is resolved with a valid type and an id of 10 to 20 digits. Makes at most 10 Bungie Platform requests, one second apart, all `GET`, no body, all through core.js `bungie()`, each matching an allow list (the manifest, one profile path for this account with at most six components, this account's lifetime stats path). Any `Actions` path is refused.

**The one exception to "every request goes through `bungie()`"** (the probe plan names it too): one `GET` of the manifest's public `DestinyLoadoutConstantsDefinition` file, matched by an exact path pattern, with no key, no cookies and no redirects, a 2 MB limit, to read one integer between 1 and 100: the slot limit.

Side effects of `bungie()`, reviewed in the code: `opsNote` adds counts to the existing `opsTelemetry` localStorage record (endpoint class, duration, outcome; never a path, id or payload; kept 7 days), and on the manifest call `gameData.noteManifest` keeps the content paths in memory only. Since PR 91 a successful profile or item read also updates any saved unconfirmed-change record (`writeHold:*` localStorage): it can lift a block when the read shows the change, or mark it ready for review. So run the probe only when the page shows no unconfirmed-change notice. The script itself writes nothing and sends nothing off the page.

Rechecked Dec 7 2026 on `10b83af`: the script text is unchanged, its 65 offline tests pass (they use a stand-in for `bungie()`, so they do not exercise current `core.js`), and the functions it relies on keep their signatures.

## Review checklist for the owner

- The allow list regexes match only the paths above.
- No `fetch` other than the one public manifest file (`credentials: 'omit'`, `redirect: 'error'`).
- Output is read by the owner before anything is saved to `docs/evidence/deep-scan/`.
- The run happens on `https://localhost:8443/` with the matching key from the CLAUDE.md table, after 05L staging acceptance and the owner's separate go ahead for this exact text.

## The script

```js
/* Deep Scan read only probe, draft v2. NOT EXECUTED. Paste into the console of https://localhost:8443/ (signed in)
   only after the owner has reviewed this exact text and said to run it.
   Reads only. Sends no request body. Prints one JSON object of counts, booleans, statuses and allow listed property names. */
(async () => {
  'use strict';
  const MAX_PLATFORM_CALLS = 10, GAP_MS = 1000, TIMEOUT_MS = 20000;
  const MAX_DEPTH = 3, MAX_NODES = 1500, MAX_LISTED_KEYS = 25, MAX_OUT_CHARS = 40000, MAX_STATIC_BYTES = 2000000;
  const BUCKET_ARTIFACT = 1506418338;
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const need = (cond, why) => { if (!cond) throw new Error('Probe refused: ' + why); };

  // ---- preconditions (nothing is sent before all hold) ----
  need(location.hostname === 'localhost' && location.protocol === 'https:', 'run only on https://localhost');
  need(typeof bungie === 'function' && typeof auth === 'object' && auth.valid(), 'sign in on this page first');
  need(typeof gameChangesOn === 'function' && gameChangesOn() === false, 'Allow In-Game Changes must be OFF for this account');
  need(document.documentElement.classList.contains('gc-ro'), 'html.gc-ro must be set (write controls dimmed)');
  const A = state && state.acct;
  need(A && /^[1-9]$/.test(String(A.membershipType)) && /^\d{10,20}$/.test(String(A.membershipId)), 'account not resolved on this page; open Vault or Characters first');
  const MT = String(A.membershipType), MID = String(A.membershipId);

  // ---- property names that may appear in the output: names of the public API spec only ----
  const NAMES = new Set((
    'activationGridLevel,activeEventCardHash,activeScore,activities,activity,activityDetails,' +
    'activityHash,activityId,activityInteractableElementIndex,activityInteractableHash,' +
    'activityModeHash,activityModeType,allTime,alpha,applicableMembershipTypes,artRegions,' +
    'artifactHash,availableActivities,availableActivityInteractables,availableQuests,' +
    'baseCharacterLevel,basic,bindStatus,blue,booleanActivityOptions,breakerType,breakerTypeHash,' +
    'bucketHash,bungieGlobalDisplayName,bungieGlobalDisplayNameCode,canAcquire,canEquip,canInsert,' +
    'canJoin,canLead,cannotEquipReason,challenges,channelHash,characterActivities,' +
    'characterCollectibles,characterCraftables,characterCurrencyLookups,characterEquipment,' +
    'characterId,characterIds,characterInventories,characterKiosks,characterLoadouts,' +
    'characterPlugSets,characterPresentationNodes,characterProgressions,characterRecords,' +
    'characterRenderData,characterStringVariables,characterUninstancedItemComponents,characters,' +
    'checklists,classHash,classType,closedReasons,collectibles,collectionBadgesRootNodeHash,' +
    'collectionCategoriesRootNodeHash,colorHash,commendationNodePercentagesByHash,' +
    'commendationNodeScoresByHash,commendationScoresByHash,complete,completed,completedCount,' +
    'completionStatus,completionValue,count,countIsConstant,craftables,craftingRootNodeHash,' +
    'crossSaveOverride,currencyPaid,currentActivity,currentActivityHash,currentActivityModeHash,' +
    'currentActivityModeHashes,currentActivityModeType,currentActivityModeTypes,currentGuardianRank,' +
    'currentPlaylistActivityHash,currentProgress,currentResetCount,currentSeasonHash,' +
    'currentSeasonPassHash,currentSeasonRewardPowerCap,currentStepStats,customDyes,customization,' +
    'daily,dailyLimit,dailyProgress,damageType,damageTypeHash,data,dateActivityStarted,dateCompleted,' +
    'dateLastPlayed,decalColor,decalIndex,deleteOnAction,deleted,destinationHash,difficultyTier,' +
    'difficultyTierCollectionHash,difficultyTierCollections,difficultyTierIndex,difficultyTiers,' +
    'directorActivityHash,disabled,displayBehavior,displayLevel,displayName,displayValue,dyeHash,' +
    'dyes,earned,emblemBackgroundPath,emblemColor,emblemHash,emblemPath,enableFailIndexes,enabled,' +
    'endDate,endTime,energy,energyCapacity,energyType,energyTypeHash,energyUnused,energyUsed,entries,' +
    'equipRequiredLevel,equipment,eventCardHashesOwned,expirationDate,expiresOn,eyeColor,face,' +
    'factionHash,factionVendorIndex,factions,failedRequirementIndexes,failureIndexes,featureColors,' +
    'featureIndex,featuredRecordHashes,fireteamRequirementFailureIndices,fixedActivitySkulls,' +
    'flavorObjective,gearTier,genderHash,genderType,green,gridProgression,hairColors,hairIndex,' +
    'hasConditionalVisibility,hasVirtualStackSize,hash,hidden,highestOpposingFactionScore,iconHash,' +
    'iconPath,index,insertFailIndexes,instanceId,instances,integerValuesByHash,intervalObjectives,' +
    'intervalsRedeemedCount,invisible,isActivated,isActive,isCompleted,isEnabled,isEquipped,' +
    'isFocusedActivity,isGridComplete,isNew,isPrivate,isPublic,isUnlocked,isVisible,isWrapper,' +
    'itemComponents,itemHash,itemInstanceId,itemLevel,itemQuantities,itemQuantity,itemReceived,' +
    'itemState,itemValueVisibility,items,joinability,kioskItems,lastCompletedStoryHash,' +
    'lastOrbitedDestinationHash,leaderRequirementFailureIndices,legacyScore,level,levelCap,' +
    'levelProgression,licenseUnlockHash,lifetimeHighestGuardianRank,lifetimeScore,light,lipColor,' +
    'loadoutRequirementIndex,loadouts,location,locationHash,lockable,materialRequirementSetHash,' +
    'materialRequirementSetStates,materialRequirementStates,materialsToUpgrade,maxStackSize,' +
    'membershipId,membershipType,merged,mergedAllCharacters,mergedDeletedCharacters,metricHash,' +
    'metricObjective,metrics,metricsRootNodeHash,milestoneHash,milestones,minutesPlayedThisSession,' +
    'minutesPlayedTotal,mode,modes,modifierHashes,monthly,nameHash,newnessFlaggedCollectibleHashes,' +
    'nextLevelAt,nextStepStats,nodeHash,nodeIndex,nodeStatsBlock,nodes,numberOfOpponents,' +
    'numberOfPlayers,objective,objectiveHash,objectiveProgress,objectives,objectivesPerPlug,' +
    'omitFromRequirements,openSlots,order,overrideStyleItemHash,partyMembers,peerView,' +
    'percentToNextLevel,period,perkHash,perks,personality,pga,phaseHash,phases,platformSilver,' +
    'plugHash,plugItemHash,plugItemHashes,plugObjectives,plugSetHash,plugStates,plugs,' +
    'pointProgression,pointsAcquired,pointsToUnlock,pointsUsed,powerBonus,powerBonusProgression,' +
    'previewItemHash,primaryStat,privacy,privacySetting,profile,profileCollectibles,' +
    'profileCommendations,profileCurrencies,profileInventory,profileKiosks,profilePlugSets,' +
    'profilePresentationNodes,profileProgression,profileRecords,profileStringVariables,' +
    'profileTransitoryData,progress,progressPercent,progressToNextLevel,progressValue,' +
    'progressionHash,progressions,purchasedByCharacterId,quality,quantity,questHash,questItemHash,' +
    'questlineItemHash,quests,raceHash,raceType,receipts,recentCollectibleHashes,recommendedLight,' +
    'recordCategoriesRootNodeHash,recordCategoryScore,recordSealsRootNodeHash,records,red,redeemed,' +
    'referenceId,refundPolicy,renderData,renewedGuardianRank,resetCount,resets,' +
    'responseMintedTimestamp,results,reusablePlugs,rewardCategoryHash,rewardEntryHash,' +
    'rewardItemSocketOverrideStates,rewardItemStates,rewardItemStats,rewardItems,rewardVisibilty,' +
    'rewards,score,scoreDetailValues,season,seasonHashes,seasonPassHashes,seasonResets,' +
    'seasonalArtifact,secondaryComponentsMintedTimestamp,selectableSkullCollectionHash,' +
    'selectableSkullCollections,selectableSkulls,sequenceNumber,skinColor,skullIdentifierHash,' +
    'sockets,stackSize,startDate,startTime,started,statHash,statId,state,stats,status,stepHash,' +
    'stepIndex,stepObjectives,supplementalDisplayName,talentGridHash,talentGrids,tierHash,tiers,' +
    'timeToExpiration,titleRecordHash,tooltipNotificationIndexes,totalScore,tracked,trackedDate,' +
    'trackedRecordHash,tracking,transferStatus,uiStyle,unclaimedOrderRewards,' +
    'uninstancedItemObjectives,uninstancedItemPerks,unlockHashesRequiredToEquip,useCustomDyes,' +
    'userInfo,value,values,variants,vendorHash,vendorHashes,vendorReceipts,vendors,versionNumber,' +
    'versionsOwned,visible,visibleRewards,wearHelmet,weeklyLimit,weeklyProgress,weighted,'
  ).split(',').filter(Boolean));
  // anything else (account derived dictionary keys, display names, ids, hashes) is never printed, only counted

  // ---- the only Platform requests this script can make ----
  const ALLOWED = [
    /^\/Destiny2\/Manifest\/$/,
    new RegExp('^/Destiny2/' + MT + '/Profile/' + MID + '/\\?components=\\d{3,4}(,\\d{3,4}){0,5}$'),
    new RegExp('^/Destiny2/' + MT + '/Account/' + MID + '/Stats/$')
  ];
  const OUT = { probe: 'deep-scan-v2', at: new Date().toISOString().slice(0, 10), stopped: null, calls: [], notRun: [], manifest: null, loadouts: null, components: {} };
  let calls = 0, stopped = false;
  const stop = (name, cls) => { if (!stopped) { stopped = true; OUT.stopped = { at: name, why: cls }; } };

  // any thrown error, throttle, 5xx, non 1 ErrorCode or malformed answer ends the run (nothing is retried)
  const errClass = e => {
    const code = +e.code || 0, msg = String(e && e.message || '');
    if ([36, 37, 38, 51, 1672].includes(code) || +e.wait > 0 || /thrott|too many|too quickly/i.test(msg)) return 'throttled';
    if (/HTTP 5\d\d|\b5\d\d\b/.test(msg)) return 'http5xx';
    if (/timed out/i.test(msg)) return 'timeout';
    if (code) return 'bungieError';
    return 'failed';
  };
  const platform = async path => {
    need(!stopped, 'stopped earlier');
    need(ALLOWED.some(r => r.test(path)), 'path not on the allow list');
    need(!/Actions/i.test(path), 'an action path was asked for');
    need(++calls <= MAX_PLATFORM_CALLS, 'more than ' + MAX_PLATFORM_CALLS + ' requests');
    if (calls > 1) await sleep(GAP_MS);
    const r = await bungie(path, null, false, { timeout: TIMEOUT_MS });   // GET, no body, through core.js bungie()
    if (r === null || typeof r !== 'object' || Array.isArray(r)) throw Object.assign(new Error('malformed'), { malformed: true });
    return r;
  };

  // ---- redaction: structure only, bounded, names from the spec only ----
  let nodes = 0;
  const shape = (v, d = 0) => {
    if (++nodes > MAX_NODES) return 'cut';
    if (v === null) return 'null';
    if (Array.isArray(v)) return { array: v.length, item: v.length && d < MAX_DEPTH ? shape(v[0], d + 1) : null };
    if (typeof v === 'object') {
      const ks = Object.keys(v);
      const known = ks.filter(k => NAMES.has(k));
      if (ks.length > known.length) {   // some key is not a spec name: a dictionary keyed by ids, hashes or names
        return { dict: ks.length, known: known.length, value: d < MAX_DEPTH && ks.length ? shape(v[ks[0]], d + 1) : null };
      }
      if (d >= MAX_DEPTH) return { keys: ks.length };
      const listed = known.sort().slice(0, MAX_LISTED_KEYS);
      const o = {}; for (const k of listed) o[k] = shape(v[k], d + 1);
      if (ks.length > listed.length) o.more = ks.length - listed.length;
      return { obj: o };
    }
    return typeof v;   // 'string' | 'number' | 'boolean', never the value
  };
  // one component answer -> a status, never a guess: ok | disabled | private | missing | malformed
  const compStatus = c => {
    if (c === undefined || c === null) return { status: 'missing' };
    if (typeof c !== 'object' || Array.isArray(c)) return { status: 'malformed' };
    if (c.disabled === true) return { status: 'disabled' };
    const p = typeof c.privacy === 'number' && c.privacy >= 0 && c.privacy <= 3 ? c.privacy : null;
    if (c.data === undefined || c.data === null) return { status: p !== null && p > 1 ? 'private' : 'missing', privacy: p };
    if (typeof c.data !== 'object') return { status: 'malformed' };
    return { status: 'ok', privacy: p };
  };
  // a malformed component is an unsafe response and stops the run; private, disabled or missing are recorded as such (unknown, never absent) and the run continues
  const comps = (r, names) => { for (const n of names) { const c = r[n], s = compStatus(c); if (s.status === 'malformed') throw Object.assign(new Error('malformed'), { malformed: true }); OUT.components[n] = s.status === 'ok' ? Object.assign(s, { data: shape(c.data) }) : s; } };

  const step = async (name, path, fn) => {
    if (stopped) { OUT.notRun.push(name); return null; }
    try {
      const r = await platform(path);
      OUT.calls.push({ name, ok: true });
      if (fn) await fn(r);   // awaited: an error inside the callback also stops the run
      return r;
    } catch (e) {
      OUT.calls.push({ name, ok: false });
      stop(name, e && e.malformed ? 'malformed' : errClass(e || {}));
      return null;
    }
  };
  const prof = c => '/Destiny2/' + MT + '/Profile/' + MID + '/?components=' + c;

  // 1 manifest: version present, table count, the public loadout constants file (slot limit)
  await step('manifest', '/Destiny2/Manifest/', async m => {
    const p = m.jsonWorldComponentContentPaths && m.jsonWorldComponentContentPaths.en;
    if (!p || typeof p !== 'object') throw Object.assign(new Error('malformed'), { malformed: true });
    OUT.manifest = { versionPresent: typeof m.version === 'string', tables: Math.min(Object.keys(p).length, 500), loadoutCountPerCharacter: 'unavailable' };
    const rel = p.DestinyLoadoutConstantsDefinition;
    if (rel === undefined) return;
    if (typeof rel !== 'string' || !/^\/common\/destiny2_content\/json\/en\/DestinyLoadoutConstantsDefinition-[0-9a-f-]{3,80}\.json$/.test(rel)) throw Object.assign(new Error('malformed'), { malformed: true });
    const r = await fetch('https://www.bungie.net' + rel, { method: 'GET', credentials: 'omit', cache: 'no-store', redirect: 'error' });   // the one non Platform request: public static file, no key, no cookies
    if (!r || r.status >= 500) throw new Error('HTTP ' + (r ? r.status : 'none'));
    if (!r.ok) throw Object.assign(new Error('static file refused'), { code: 1 });
    const len = +(r.headers && r.headers.get && r.headers.get('content-length')) || 0;
    if (len > MAX_STATIC_BYTES) throw Object.assign(new Error('malformed'), { malformed: true });
    const j = await r.json();
    const first = j && typeof j === 'object' ? j[Object.keys(j)[0]] : null;
    const n = first && first.loadoutCountPerCharacter;
    if (!Number.isInteger(n) || n < 1 || n > 100) throw Object.assign(new Error('malformed'), { malformed: true });
    OUT.manifest.loadoutCountPerCharacter = n;
  });

  // 2 profile summary and characters
  await step('100,200', prof('100,200'), r => comps(r, ['profile', 'characters']));

  // 3 loadout join: 206 with where items are (102 vault, 201 inventory, 205 equipped)
  await step('102,201,205,206', prof('102,201,205,206'), r => {
    comps(r, ['profileInventory', 'characterInventories', 'characterEquipment', 'characterLoadouts']);
    const st = n => (OUT.components[n] || {}).status;
    const joinComplete = ['profileInventory', 'characterInventories', 'characterEquipment'].every(n => st(n) === 'ok');
    const have206 = st('characterLoadouts') === 'ok';
    // where each instance is: vault (102), character inventory (201), equipped (205)
    const bucketOf = new Map();
    const take = list => { if (Array.isArray(list)) for (const it of list) if (it && it.itemInstanceId) bucketOf.set(String(it.itemInstanceId), +it.bucketHash); };
    if (joinComplete) {
      take(r.profileInventory.data.items);
      for (const c of Object.values(r.characterInventories.data)) take(c && c.items);
      for (const c of Object.values(r.characterEquipment.data)) take(c && c.items);
    }
    const perCharacter = [];
    let matchedArtifact = 0, unmatched = 0, entries = 0, slotsHoldingGear = 0, slotCounts = [];
    if (have206) {
      for (const c of Object.values(r.characterLoadouts.data)) {
        const slots = c && Array.isArray(c.loadouts) ? c.loadouts : [];
        slotCounts.push(Math.min(slots.length, 100));
        for (const s of slots) {
          const items = (s && Array.isArray(s.items) ? s.items : []).filter(i => i && i.itemInstanceId && String(i.itemInstanceId) !== '0');
          if (items.length) slotsHoldingGear++;
          for (const i of items) {
            entries++;
            const b = bucketOf.get(String(i.itemInstanceId));
            if (b === undefined) unmatched++;
            else if (b === BUCKET_ARTIFACT) matchedArtifact++;
          }
        }
      }
    }
    // three outcomes, never "absent" without a complete join: present (an entry matches the artifact bucket),
    // absent (206 read, join complete, every entry matched, none is the artifact), unknown (anything else)
    const artifact = !have206 ? 'unknown' : matchedArtifact > 0 ? 'present' : (joinComplete && unmatched === 0) ? 'absent' : 'unknown';
    OUT.loadouts = { artifact, have206, joinComplete, characters: slotCounts.length, slotsPerCharacter: slotCounts, slotsHoldingGear, entries, matchedArtifactEntries: matchedArtifact, unmatchedEntries: unmatched };
  });

  // 4 to 8 other components, six or fewer per request
  for (const [name, list] of [['104,202', ['profileProgression', 'characterProgressions']], ['204', ['characterActivities']], ['700,800', ['profilePresentationNodes', 'characterPresentationNodes', 'profileCollectibles', 'characterCollectibles']], ['900,1100', ['profileRecords', 'characterRecords', 'metrics']], ['1300,1400', ['characterCraftables', 'profileCommendations']]]) {
    await step(name, prof(name), r => comps(r, list));
  }
  // 9 optional lifetime stats shape (only if the call budget is left)
  if (!stopped && calls < MAX_PLATFORM_CALLS) await step('accountStats', '/Destiny2/' + MT + '/Account/' + MID + '/Stats/', r => { OUT.accountStats = shape(r); });

  // ---- fail closed ----
  // every key in the output must be one this script writes or a spec name; values are numbers, booleans or fixed words
  const OWN = new Set(['probe', 'at', 'stopped', 'why', 'calls', 'name', 'ok', 'notRun', 'manifest', 'versionPresent', 'tables', 'loadoutCountPerCharacter', 'loadouts', 'artifact', 'have206', 'joinComplete', 'characters', 'slotsPerCharacter', 'slotsHoldingGear', 'entries', 'matchedArtifactEntries', 'unmatchedEntries', 'components', 'status', 'privacy', 'data', 'array', 'item', 'dict', 'known', 'value', 'obj', 'keys', 'more', 'accountStats']);
  const COMPONENT_KEYS = new Set(['profile', 'characters', 'profileInventory', 'characterInventories', 'characterEquipment', 'characterLoadouts', 'profileProgression', 'characterProgressions', 'characterActivities', 'profilePresentationNodes', 'characterPresentationNodes', 'profileCollectibles', 'characterCollectibles', 'profileRecords', 'characterRecords', 'metrics', 'characterCraftables', 'profileCommendations']);
  const keysOk = (v, inComponents = false) => {
    if (v === null || typeof v !== 'object') return true;
    if (Array.isArray(v)) return v.every(x => keysOk(x));
    return Object.keys(v).every(k => (OWN.has(k) || NAMES.has(k) || (inComponents && COMPONENT_KEYS.has(k))) && keysOk(v[k], k === 'components'));
  };
  const text = JSON.stringify(OUT);
  const BAD = [/\d{9,}/, /[0-9a-f]{24,}/i, /bearer/i, /#\d{4}\b/, new RegExp(MID), /@/, /https?:/i];
  if (!keysOk(OUT) || text.length > MAX_OUT_CHARS || BAD.some(r => r.test(text))) { console.log('Probe output withheld: the redaction or size check failed. Nothing was recorded.'); return; }
  console.log(text);
})();
```

## Offline tests (`node test2.js`, no network, fake world; names and ids in it are invented)

```js
// Offline tests for probe2.js: no network, no Bungie, fake world. Run: node test2.js
const fs = require('fs'), vm = require('vm');
const SRC = fs.readFileSync(__dirname + '/probe2.js', 'utf8');
let pass = 0, fail = 0; const ok = (c, m, x) => { if (c) pass++; else { fail++; console.log('FAIL', m, x === undefined ? '' : JSON.stringify(x)); } };
const MID = '4611686018400000001', CID = '2305843009301234561', ART = 1506418338;
const base = () => ({
  manifest: { version: 'v', jsonWorldComponentContentPaths: { en: { DestinyLoadoutConstantsDefinition: '/common/destiny2_content/json/en/DestinyLoadoutConstantsDefinition-abc-123.json', A: '/a' } } },
  inv: [{ itemInstanceId: '111', bucketHash: 138197802 }],
  chInv: [{ itemInstanceId: '112', bucketHash: 3448274439 }],
  eq: [{ itemInstanceId: '222', bucketHash: ART }, { itemInstanceId: '223', bucketHash: 3284755031 }],
  slots: [{ items: [{ itemInstanceId: '222', plugItemHashes: [1, 2] }, { itemInstanceId: '223', plugItemHashes: [] }] }, { items: [] }],
  staticFile: { 1: { loadoutCountPerCharacter: 20 } }
});
async function run(over, o) {
  o = o || {}; const W = Object.assign(base(), over || {}); const reqs = [], fetches = [], logs = [];
  const ctx = {
    location: { hostname: o.host || 'localhost', protocol: 'https:' },
    document: { documentElement: { classList: { contains: c => c === 'gc-ro' && o.gcro !== false } } },
    auth: { valid: () => o.signed !== false }, gameChangesOn: () => o.gcOn === true,
    state: { acct: 'acct' in o ? o.acct : { membershipType: 3, membershipId: MID } },
    console: { log: s => logs.push(s) }, setTimeout: f => { f(); return 0; }, Date, JSON, Object, Array, Set, Map, Math, Number, String, RegExp, Error, Promise, Boolean, Symbol,
    bungie: async (path, body) => {
      reqs.push(path); if (body) throw new Error('body sent');
      if (o.throwOn && o.throwOn(path, reqs.length)) throw o.throwOn(path, reqs.length);
      if (o.answer) { const a = o.answer(path, reqs.length, W); if (a !== undefined) return a; }
      if (path === '/Destiny2/Manifest/') return W.manifest;
      const comp = (path.match(/components=([\d,]+)/) || [])[1] || '';
      const r = {}, has = n => comp.split(',').includes(String(n));
      if (has(100)) { r.profile = { data: { userInfo: { displayName: 'Alice#1234' } }, privacy: 1 }; }
      if (has(200)) r.characters = { data: { [CID]: { light: 100 } }, privacy: 1 };
      if (has(102)) r.profileInventory = o.noInv ? { privacy: 1, disabled: true } : { data: { items: W.inv }, privacy: 1 };
      if (has(201)) r.characterInventories = { data: { [CID]: { items: W.chInv } }, privacy: 1 };
      if (has(205)) { if (!o.no205) r.characterEquipment = { data: { [CID]: { items: W.eq } }, privacy: 1 }; }
      if (has(206)) r.characterLoadouts = o.dis206 ? { disabled: true, privacy: 1 } : { data: { [CID]: { loadouts: W.slots } }, privacy: 1 };
      if (/components=104/.test(path)) { r.profileProgression = { data: { artifactState: 1 }, privacy: 1 }; r.characterProgressions = { data: { [CID]: { level: 1 } }, privacy: 1 }; }
      if (has(204)) r.characterActivities = { data: { [CID]: { currentActivityHash: 5 } }, privacy: 1 };
      if (has(700)) { r.profilePresentationNodes = { data: { nodes: { 1: { state: 1 } } }, privacy: 1 }; }
      if (has(900)) r.profileRecords = { data: { records: { 77: { state: 1 } }, score: 5 }, privacy: 1 };
      if (/\/Stats\/$/.test(path)) return { mergedAllCharacters: { merged: { allTime: { a: { basic: { value: 1 } } } } }, characters: [{ characterId: CID }] };
      return r;
    },
    fetch: async (url, opts) => { fetches.push([url, opts]); if (o.fetch) return o.fetch(url, opts); return { status: 200, ok: true, headers: { get: () => '100' }, json: async () => W.staticFile }; }
  };
  ctx.globalThis = ctx; vm.createContext(ctx);
  let threw = null; try { await vm.runInContext(SRC, ctx); } catch (e) { threw = e; }
  const out = logs.length ? logs[logs.length - 1] : null; let j = null; try { j = JSON.parse(out); } catch {}
  return { reqs, fetches, out, j, threw };
}
const T = async () => {
  // ---- baseline: complete world, artifact present ----
  let r = await run(); ok(r.j && !r.j.stopped, 'baseline runs', r.out);
  ok(r.j.loadouts.artifact === 'present' && r.j.loadouts.matchedArtifactEntries === 1 && r.j.loadouts.unmatchedEntries === 0, 'artifact present, matched', r.j.loadouts);
  ok(r.j.manifest.loadoutCountPerCharacter === 20, 'slot limit read'); ok(r.reqs.length === 9, 'nine platform requests', r.reqs.length);
  ok(r.reqs.every(p => !/Actions/.test(p) && (p === '/Destiny2/Manifest/' || p.includes('/3/') && p.includes(MID))), 'only allowed paths');
  ok(r.fetches.length === 1 && r.fetches[0][1].credentials === 'omit' && r.fetches[0][1].method === 'GET' && r.fetches[0][1].redirect === 'error', 'one public GET, no credentials, no redirects');
  ok(!/Alice|1234|2305843009301234561|4611686018400000001/.test(r.out), 'no names or ids in output', r.out.slice(0, 200));
  // ---- artifact verdicts ----
  const noArt = { eq: [{ itemInstanceId: '223', bucketHash: 3284755031 }], slots: [{ items: [{ itemInstanceId: '223' }] }] };
  r = await run(noArt); ok(r.j.loadouts.artifact === 'absent', 'absent only with a complete join and every entry matched', r.j.loadouts);
  r = await run({ eq: [{ itemInstanceId: '223', bucketHash: 3284755031 }], slots: [{ items: [{ itemInstanceId: '223' }, { itemInstanceId: '999' }] }] }); ok(r.j.loadouts.artifact === 'unknown' && r.j.loadouts.unmatchedEntries === 1, 'unmatched instance: unknown, not absent', r.j.loadouts);
  r = await run(noArt, { no205: true }); ok(r.j.loadouts.artifact === 'unknown' && r.j.loadouts.joinComplete === false, 'missing 205: unknown', r.j.loadouts);
  r = await run(noArt, { noInv: true }); ok(r.j.loadouts.artifact === 'unknown' && r.j.components.profileInventory.status === 'disabled', 'disabled 102: unknown, recorded disabled', r.j.loadouts);
  r = await run({}, { dis206: true }); ok(r.j.loadouts.artifact === 'unknown' && r.j.loadouts.have206 === false && r.j.components.characterLoadouts.status === 'disabled', '206 disabled: unknown', r.j.loadouts);
  r = await run({ slots: [] }); ok(r.j.loadouts.artifact === 'absent' && r.j.loadouts.entries === 0, 'readable empty 206 with a complete join: absent (no entries)');
  // ---- failures: each stops the run, nothing retried, later steps are notRun, never "absent" ----
  const thr = [['throttle code', Object.assign(new Error('Too many'), { code: 36 }), 'throttled'], ['wait', Object.assign(new Error('x'), { wait: 5 }), 'throttled'], ['5xx', new Error('Bungie API returned HTTP 503'), 'http5xx'], ['timeout', new Error('Bungie request timed out after 20 s'), 'timeout'], ['bungie error', Object.assign(new Error('Nope'), { code: 1601 }), 'bungieError'], ['plain', new Error('boom'), 'failed']];
  for (const [n, e, cls] of thr) { r = await run({}, { throwOn: (p, i) => i === 3 ? e : null }); ok(r.j.stopped && r.j.stopped.why === cls, 'thrown ' + n + ' -> ' + cls, r.j.stopped); ok(r.reqs.length === 3 && r.j.notRun.length >= 4, 'no more requests after ' + n, [r.reqs.length, r.j.notRun]); ok(!r.j.loadouts, 'no loadout verdict after a failed step'); }
  r = await run({}, { throwOn: (p, i) => i === 3 ? Object.assign(new Error('Too many'), { code: 36 }) : null }); ok(r.j.loadouts === null || r.j.loadouts === undefined, 'failed join step leaves no verdict (unknown, not absent)');
  // ---- malformed responses (returned, not thrown) ----
  for (const [n, bad] of [['array', []], ['null', null], ['string', 'x'], ['number', 5]]) { r = await run({}, { answer: (p, i) => i === 2 ? bad : undefined }); ok(r.j.stopped && r.j.stopped.why === 'malformed', 'returned ' + n + ' stops as malformed', r.j.stopped); }
  r = await run({}, { answer: (p, i) => i === 3 ? { profileInventory: 'x', characterInventories: { data: 5 }, characterEquipment: [], characterLoadouts: { data: [] } } : undefined }); ok(r.j && r.j.stopped && r.j.stopped.why === 'malformed' && !r.j.loadouts && r.reqs.length === 3, 'a malformed component stops the run and leaves no verdict', r.j && [r.j.stopped, r.j.loadouts]);
  r = await run({}, { answer: (p, i) => i === 3 ? { profileInventory: { privacy: 3 }, characterInventories: { data: { [CID]: { items: [] } }, privacy: 1 }, characterEquipment: { data: {}, privacy: 1 }, characterLoadouts: { data: { [CID]: { loadouts: [] } }, privacy: 1 } } : undefined }); ok(r.j && !r.j.stopped && r.j.components.profileInventory.status === 'private' && r.j.loadouts.artifact === 'unknown', 'private or missing components are recorded, the run continues, the verdict is unknown', r.j && r.j.loadouts);
  r = await run({ manifest: { version: 'v' } }); ok(r.j.stopped && r.j.stopped.why === 'malformed' && r.reqs.length === 1, 'manifest without paths: stop (the callback is awaited)', r.j.stopped);
  // ---- the public static file ----
  r = await run({}, { fetch: async () => ({ status: 503, ok: false, headers: { get: () => '1' }, json: async () => ({}) }) }); ok(r.j.stopped && r.j.stopped.why === 'http5xx', 'static file 5xx stops', r.j.stopped);
  r = await run({}, { fetch: async () => { throw new Error('network'); } }); ok(r.j.stopped && r.j.stopped.at === 'manifest', 'static file network error stops (awaited)', r.j.stopped);
  r = await run({}, { fetch: async () => ({ status: 200, ok: true, headers: { get: () => '9999999' }, json: async () => base().staticFile }) }); ok(r.j.stopped && r.j.stopped.why === 'malformed', 'oversized static file refused');
  r = await run({ staticFile: { 1: { loadoutCountPerCharacter: 'twenty' } } }); ok(r.j.stopped && r.j.stopped.why === 'malformed', 'non numeric slot limit refused');
  r = await run({ staticFile: { 1: { loadoutCountPerCharacter: 5000 } } }); ok(r.j.stopped, 'absurd slot limit refused');
  r = await run({ manifest: { version: 'v', jsonWorldComponentContentPaths: { en: { DestinyLoadoutConstantsDefinition: 'https://evil.example/x.json' } } } }); ok(r.j.stopped && r.fetches.length === 0, 'hostile manifest path: no fetch', r.fetches);
  r = await run({ manifest: { version: 'v', jsonWorldComponentContentPaths: { en: { DestinyLoadoutConstantsDefinition: '/common/destiny2_content/json/en/../../x.json' } } } }); ok(r.j.stopped && r.fetches.length === 0, 'path traversal: no fetch');
  r = await run({ manifest: { version: 'v', jsonWorldComponentContentPaths: { en: { A: '/a' } } } }); ok(!r.j.stopped && r.j.manifest.loadoutCountPerCharacter === 'unavailable' && r.fetches.length === 0, 'no loadout constants entry: unavailable, run continues');
  // ---- preconditions and unexpected paths ----
  for (const [n, o] of [['not localhost', { host: 'example.com' }], ['signed out', { signed: false }], ['writes allowed', { gcOn: true }], ['no gc-ro', { gcro: false }], ['bad account type', { acct: { membershipType: 0, membershipId: MID } }], ['hostile account id', { acct: { membershipType: 3, membershipId: '123/../../Actions' } }], ['short account id', { acct: { membershipType: 3, membershipId: '12' } }], ['no account', { acct: null }]]) { r = await run({}, o); ok(r.reqs.length === 0 && r.fetches.length === 0 && r.threw, 'refused before any request: ' + n, [r.reqs, r.threw && r.threw.message]); }
  r = await run(); ok(r.reqs.length <= 10, 'call budget');
  // ---- redaction ----
  const evil = {}; for (let i = 0; i < 300; i++) evil['Name' + i + '#12' + String(i).padStart(2, '0')] = { x: 1 };
  r = await run({}, { answer: (p, i) => /components=204/.test(p) ? { characterActivities: { data: evil, privacy: 1 } } : undefined }); ok(r.j && !/Name\d|#12/.test(r.out) && r.j.components.characterActivities.data.dict === 300, 'account derived dictionary keys are counted, not printed', r.j && r.j.components.characterActivities);
  const hashes = {}; for (let i = 0; i < 50; i++) hashes[String(1000000000 + i)] = { state: 1 }; hashes.itemInstanceId = 'x';
  r = await run({}, { answer: (p) => /components=900/.test(p) ? { profileRecords: { data: { records: hashes }, privacy: 1 } } : undefined }); ok(r.j && !/1000000\d{3}/.test(r.out), 'numeric hash keys never printed');
  r = await run({}, { answer: (p) => /components=900/.test(p) ? { profileRecords: { data: { someIdentityLeak: { a: 1 }, records: { x: 1 } }, privacy: 1 } } : undefined }); ok(r.j && !/someIdentityLeak/.test(r.out), 'a key that is not a spec name is never printed');
  let deep = { a: 1 }; for (let i = 0; i < 200; i++) deep = { records: deep };
  r = await run({}, { answer: (p) => /components=900/.test(p) ? { profileRecords: { data: deep, privacy: 1 } } : undefined }); ok(r.j && r.out.length < 5000, 'deep nesting is cut at the depth limit', r.out && r.out.length);
  const wide = {}; for (const k of ['records', 'score', 'state', 'objectives', 'progress', 'completionValue', 'dateCompleted', 'itemHash', 'items', 'plugs', 'sockets', 'stats', 'level', 'light', 'data', 'privacy', 'disabled', 'characterId', 'classType', 'raceType', 'genderType', 'emblemHash', 'baseCharacterLevel', 'minutesPlayedTotal', 'minutesPlayedThisSession', 'dateLastPlayed', 'titleRecordHash', 'percentToNextLevel', 'bucketHash']) wide[k] = 1;
  r = await run({}, { answer: (p) => /components=900/.test(p) ? { profileRecords: { data: wide, privacy: 1 } } : undefined }); ok(r.j && (r.j.components.profileRecords.data.obj.more || 0) >= 1, 'listed keys are capped, the rest counted', r.j && r.j.components.profileRecords.data);
  const bigArr = []; for (let i = 0; i < 100000; i++) bigArr.push({ a: i });
  r = await run({}, { answer: (p) => /components=900/.test(p) ? { profileRecords: { data: { records: bigArr }, privacy: 1 } } : undefined }); ok(r.j && r.out.length < 40000, 'huge arrays reduce to a length and one shape');
  r = await run({}, { answer: (p) => /components=900/.test(p) ? { profileRecords: { data: { score: 'Bearer abcdef' }, privacy: 1 } } : undefined }); ok(r.j && !/Bearer|abcdef/.test(r.out), 'string values are never printed');
  // size and redaction guard (fail closed): a hostile top level name that matches nothing still cannot leak
  r = await run({}, { answer: (p, i) => i === 8 ? { 'tok-1234567890123456': 1 } : undefined }); ok(r.out === null || /withheld|^\{/.test(r.out) && !/1234567890123456/.test(r.out), 'unexpected top level key never printed', r.out && r.out.slice(0, 120));
  // the withheld path itself: force a leak into a value the guard must catch
  r = await run({}, { acct: { membershipType: 3, membershipId: MID }, answer: (p, i) => i === 2 ? { profile: { data: { membershipId: MID }, privacy: 1 }, characters: { data: {}, privacy: 1 } } : undefined }); ok(!/4611686018400000001/.test(r.out), 'account id never escapes');
  console.log(pass + ' passed, ' + fail + ' failed');
  process.exit(fail ? 1 : 0);
};
T().catch(e => { console.log('HARNESS ERROR', e.stack); process.exit(2); });
```
