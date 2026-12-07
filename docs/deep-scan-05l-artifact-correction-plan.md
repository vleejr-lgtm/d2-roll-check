# 05L release safety: native loadout actions and the artifact (proposed fixtures, wording and plan)

> **Status Dec 7 2026: historical plan. 05L is released (main `8f57f22`).** The text below is kept as written on Dec 6 and its sequence no longer applies.
> Shipped: the artifact bucket is named; the approved sentences show before Equip, Save, Overwrite and Clear; the artifact perk selection reads back as Unconfirmed; fixtures are in `tests/gamelo_tests.js`.
> Changed from the plan (owner condition): the artifact sentences show only when the read positively identifies an artifact. A missing or unrecognized item gets a generic uncertainty sentence instead.
> Still open: whether component 206 carries the artifact on a live account (probe not run), what Equip and Snapshot do to the selected perks (needs separately approved game writes), and a look at the native Equip review on a real slot.

**Proposal only. Prepared outside PR 86, which stays at head `2d695c5` while the owner finishes staging acceptance.** Nothing here is applied, no game action is invoked, and no live account is touched. Part of PR 88 (docs only). Background and evidence: `docs/deep-scan-05g-artifact-loadout-risk.md`. The shape of the unknown is read by the probe script draft, which is also not run.

Owner decision Dec 6 2026: this is a 05L release safety requirement. After the owner finishes staging acceptance, the owner authorizes the verified correction, then regression and CI run and staging is redeployed.

## 1. Sequence

1. Owner finishes staging acceptance on `2d695c5-1`.
2. Owner runs, or authorizes, the read only probe (script draft, row 11b) and the public `loadoutCountPerCharacter` read. Result recorded as counts only.
3. Branch on the result (section 5).
4. Owner authorizes the correction commit on PR 86. Regression, CI, new staging build, owner retest.
5. A live Equip or Snapshot comparison happens only with separate explicit owner approval (section 6).

## 2. Fixture tests, written and run against the unmodified code (scratch copy, no network)

A scratch copy of `tests/gamelo_tests.js` (its world and helpers up to line 96, requiring the worktree's unmodified `gameloadouts.js` and `applyloadout.js`) plus the fixture below was run with `node`. Nothing in PR 86 changed. The fixture adds an equipped artifact (bucket 1506418338, two plug hashes) to character W1 and to its slot 0, and assumes a Snapshot would save it (the 9.7.0 behavior, unverified).

**Results against today's code**

| Case | Today |
|---|---|
| Slot with an equipped artifact the read lists: slot view | green except the label: the entry is listed with an empty slot name, shown as a plain "Item"; `missing` is 0 |
| Same: Equip, Snapshot and Clear review notes | no sentence about the artifact (red against the proposed wording) |
| Same: snapshot read back | **Verified** (the equipped artifact id is in the equipped set, so it is not "extra") |
| Same: equip read back | **Verified** (row labelled "Item") |
| Artifact entry in the slot but the profile read does not list the artifact (not in 201 or 205): equip review | green false message: `1 item is no longer in your inventory; the game equips the rest`, state `partial` |
| Same: snapshot read back | **Partly done** with row `1 saved item that were not equipped` (false report for a correct snapshot) |
| No artifact data | no artifact sentence (no noise) |

So the earlier worry "a correct snapshot is reported Partly done" is **wrong when the read lists the equipped artifact** and **right only when it does not**. Which case applies depends on whether Bungie returns the artifact in component 201 or 205, which the read only probe's join answers. The artifact being unnamed and the missing wording are real today in both cases.

**Fixture (tested)**

```js
/* ---- proposed artifact fixtures (scratch copy, run against the unmodified worktree code) ---- */
const ART = 1506418338, ART_ID = '9000000000000000777';
function withArtifact(Wd, o){
  o = o || {};
  Wd.items[ART_ID] = { id: ART_ID, hash: 7001, bucket: ART, where: W1, eq: true, sockets: [71, 72] };
  const prof = Wd.profile;
  if (o.hideFromRead) Wd.profile = (opts) => { const p = prof(opts); const strip = l => { l.items = l.items.filter(x => x.itemInstanceId !== ART_ID); }; strip(p.characterEquipment.data[W1]); return p; };
  Wd.slots[W1][0].items.push({ itemInstanceId: ART_ID, plugItemHashes: [71, 72] });
  const w = Wd.write;   // a real snapshot saves the artifact entry too (assumed 9.7.0 behavior)
  Wd.write = async (pth, body) => { await w(pth, body); if (pth.split('/')[4] === 'SnapshotLoadout' && String(body.characterId) === W1) Wd.slots[W1][body.loadoutIndex].items.push({ itemInstanceId: ART_ID, plugItemHashes: [71, 72] }); };
  return Wd;
}
(async () => {
  let Wd, r, rep;
  sec('A. artifact in a slot: view');
  Wd = withArtifact(world()); { const f = await Wd.read(); const v = G.slotView(f.game.chars[W1][0], { read: f.read, cid: W1 });
    console.log('   view.missing', v.missing, 'state', v.state, 'match', v.match, 'slots', JSON.stringify(v.items.map(x => x.slot)));
    ok(v.items.some(x => x.slot === 'artifact'), 'artifact listed as Artifact (EXPECTED RED today)', v.items.map(x => x.slot));
    ok(v.missing === 0, 'an instanced artifact the read lists is not counted missing'); }
  sec('B. review notes today');
  for (const k of ['equip', 'snapshot', 'clear', 'ident']){ r = await rev(Wd, { kind: k, cid: W1, index: 0, overwrite: true, ident: { nameHash: 12 } }); console.log('   ', k, 'canRun', r.canRun, 'issues', JSON.stringify(r.issues), 'artifactNote', r.notes.some(n => /artifact/i.test(n))); }
  r = await rev(Wd, { kind: 'equip', cid: W1, index: 0 }); ok(r.notes.some(n => /artifact/i.test(n)), 'Equip names the artifact (EXPECTED RED today)');
  sec('C. read backs today');
  Wd = withArtifact(world()); r = await rev(Wd, { kind: 'snapshot', cid: W1, index: 2, ident: { nameHash: 13, iconHash: 22, colorHash: 31 } }); rep = await G.execute(r, io(Wd));
  console.log('   snapshot with equipped artifact ->', rep.code, JSON.stringify(rep.rows.map(x => [x.what, x.ok])));
  ok(rep.code === 'verified', 'correct snapshot including the artifact reads Verified today', rep.code);
  Wd = withArtifact(world()); r = await rev(Wd, { kind: 'equip', cid: W1, index: 0 }); rep = await G.execute(r, io(Wd));
  console.log('   equip slot with artifact ->', rep.code, JSON.stringify(rep.rows.map(x => [x.what, x.ok])));
  ok(rep.code === 'verified' || rep.code === 'unchanged', 'equip read back with an artifact entry', rep.code);
  Wd = withArtifact(world(), { hideFromRead: true }); { const f = await Wd.read(); const v = G.slotView(f.game.chars[W1][0], { read: f.read, cid: W1 }); console.log('   artifact hidden from read -> missing', v.missing, 'state', v.state); 
    r = await rev(Wd, { kind: 'equip', cid: W1, index: 0 }); console.log('   equip review issues', JSON.stringify(r.issues), 'notes', JSON.stringify(r.notes.filter(n => /no longer/.test(n)))); }
  sec('D. no artifact: no noise');
  Wd = world(); r = await rev(Wd, { kind: 'equip', cid: W1, index: 0 }); ok(!r.notes.some(n => /artifact/i.test(n)), 'no artifact sentence without artifact data');
  console.log('\n' + pass + ' passed, ' + fail + ' failed (red lines marked EXPECTED are the proposed behavior)');
})().catch(e => { console.log('ERR', e.stack); });
```

Page level (`tests/e2e_game_loadouts.py`, http origin) would assert that the confirmation text for Equip, Save, Overwrite and Clear contains the artifact sentence when the fixture has an artifact entry and not otherwise.

**Consumers of `CORE` and `LABEL`** (checked by search): only `gameloadouts.js` itself and its tests; the page does not read them (`GameLoadouts.CORE` and `.LABEL` are exported but unused elsewhere). `sigOf` and `fingerprint` already include every slot item by id, so an artifact entry is already in the confirmation signature; adding a label changes no signature field. The strip's item count (`view.items.length`) already counts the artifact. Adding `artifact` to `LABEL` makes the snapshot read back require it only when the equipped set contains one (`core` is built from the keys equipped now), so a character with no artifact equipped is not a failure.

## 3. Proposed wording (exact strings, to be shown to the owner for approval)

Added to the review notes in `gameloadouts.js` only when the slot (or the equipped set, for Snapshot) includes an artifact entry:

- Equip: `This slot also includes the artifact. Equipping it may change which artifact perks are selected on this character.`
- Snapshot (empty slot): `This also saves your current artifact perk selection in the slot.`
- Snapshot over a filled slot (Overwrite): `This replaces the slot's saved artifact perk selection with your current one. It cannot be undone in game.`
- Clear: `This also removes the artifact perk selection saved in the slot.`
- `#laSnap` (Save to an in-game slot after an Apply): `Your build's artifact perks are a plan in this app. The slot saves the artifact perks that are selected in game right now, not the planned ones.`
- Live confirmation checkbox line (loadouts.html, around the `what` text): append `, including the artifact perk selection` for Equip, Save, Overwrite and Clear when the slot has artifact data.
- Docs: replace "Artifact | Not part of 206 | Never" in `docs/in-game-loadout-management.md` section 3 with the verified result and date.

Not changed: Edit name, icon and color (no artifact sentence), and the Studio's "plan only" wording about our own saved builds, which stays true.

## 4. Proposed implementation (outline, for PR 86 after authorization)

- `gameloadouts.js`: add `1506418338: 'artifact'` to `CORE` and `artifact: 'Artifact'` to `LABEL`, so slot rows and both read backs name it. Add one case for the red path above: an artifact entry in a slot that the profile read does not list is reported as "not found in this read" (a note), not as "no longer in your inventory", and does not turn a correct snapshot into Partly done.
- Notes: add the strings above in `review()` for equip, snapshot, overwrite and clear, behind `view.items.some(x => x.slot === 'artifact')` (for Snapshot, behind the equipped artifact entry).
- `loadouts.html`: pass the flag to the confirmation text; no new element ids, `data-*` hooks or storage keys.
- `applyloadout.js`: no change (the index already records instanced artifact items); add a test that it keeps doing so.
- Docs: `docs/in-game-loadout-management.md`, `docs/05l-workflows.md` (one row).
- No new write path, so `tests/mutation_audit_tests.js` file counts do not change.

## 5. Branches after the read only probe

| Probe result | What it shows | What changes |
|---|---|---|
| `present`: a 206 entry matches an item in the artifact bucket | 206 carries artifact data. It does **not** show that Equip changes the perk picks or what Snapshot saves | Sections 2 to 4 apply in full; Equip, Save and Clear stay blocked until the wording and the Unconfirmed reporting rule (6b) are in |
| `absent`: 206 read, join complete, every entry matched, none is the artifact | Weak evidence only. 206 has no timestamp: the slots may have been saved before Jun 9 2026, or with no artifact equipped | **Inconclusive for behavior.** The wording warnings and the 6b reporting rule **stay**. They are dropped only with separate evidence, such as an owner approved write test, or the owner confirming a slot saved in game after 9.7.0 with an artifact equipped |
| `unknown` (206 unavailable, join incomplete, unmatched entries) | Nothing | Treated as the risk case (approved): wording and 6b apply; the artifact part is never reported Verified |
| The run stopped early (throttle, 5xx, error, malformed) | Nothing about the artifact | Same as `unknown`; the probe is not retried automatically |
| `loadoutCountPerCharacter` is 12 while 9.7.0 says 20 | The slot change may be client side only | Record it; it says nothing about the artifact |

## 6. What stays blocked and what stays out of scope

- Blocked until the branch above is resolved: acceptance of Equip, Save current gear (including Overwrite and `#laSnap`) and Clear in the in-game slots. Edit name, icon and color is not blocked.
- A live comparison (Equip then Snapshot on the owner's own account with the artifact picks recorded first) is a game write and is **not requested here**. It needs the owner's separate explicit approval and a throwaway slot.
- Outstanding 05L closure requirements, unchanged: the diagnostic trace cleanup (`D2Trace`, `#loTraceBtn`) and the three flaky test investigations (`template_resolve`, `e2e_cloud_app`, `e2e_char_all`).

## 6b. Reporting rule for native artifact operations (owner, Dec 6 2026)

The read only probe verifies response shapes. It does not prove what a native Equip, Snapshot or Clear does to the artifact.

- **Never report a native artifact operation as Verified when the read back needed to confirm it is unavailable.** That means: no component 206 for the slot, an incomplete join (102, 201 or 205 missing, disabled, private or malformed), an artifact entry that cannot be matched to an item, or no artifact in the equipped read when the slot has one. In those cases the report says the rest was verified and the artifact part is **Unconfirmed**, with the reason, never Verified and never "absent".
- Unreadable 206 is treated as the risk case (conservative handling, approved in principle): the wording warning is shown and the artifact part cannot be reported as verified.
- Proposed fixture additions: (a) read back with 205 missing: artifact part Unconfirmed, other rows unchanged; (b) read back with an unmatched artifact entry: Unconfirmed; (c) read back with 206 unavailable after the write: Unconfirmed; (d) a complete join with the artifact matching the saved one: Verified. Equip, Snapshot and Clear each get (a) to (d).
- The wording warnings in section 3 are approved in principle by the owner; exact strings are confirmed again when the correction is authorized.

## 7. Owner acceptance needed

1. The wording strings in section 3 (approved in principle) and the reporting rule in section 6b.
2. The branch table in section 5 (including treating an unreadable 206 as the risk case).
3. That the correction lands as a commit on PR 86 only after staging acceptance, followed by regression, CI and a new staging build.
