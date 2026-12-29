/* Apply god perks for one owned weapon copy (PR 3). window.ApplyPlan; tests/apply_tests.js require()s it. No DOM, no
   requests of its own: the page hands it Bungie's answers and the two calls it may make (read the copy, insert a plug).

   What it does, in order:
   1. targets(): per activity, the recommended rolls this copy can select (roll engine v2 picks, the same data the
      unified evaluation uses), each as a list of wanted perks.
   2. build(): turns wanted perks into one step per perk socket, from Bungie's own socket data for this exact copy:
      apply (free, selectable, reversible), unchanged (already selected), blocked (the app won't send it: costs
      materials, not a perk, Bungie says it can't be inserted, the current perk could not be selected again...) or
      missing (this copy doesn't have it). Blocked and missing steps become manual instructions, never calls.
   3. execute(): reads the copy again right before writing, refuses when the account, the copy or the plan changed
      since the player confirmed, then sends one change at a time and reads the copy back after each one. Success is
      only what the read back shows. Stops on the first failure, mismatch or unexpected change.
   4. restoreWant(): the perks the copy had before, for an explicit, confirmed restore of what was applied.

   Only InsertSocketPlugFree is ever used (Bungie: free and reversible socket actions, no Advanced Write Action scope;
   the character must be in orbit, a social space, or offline). Nothing here crafts, enhances, spends, unlocks,
   transfers, equips or dismantles anything. */
(function (root){
  'use strict';
  const VERSION = 'apply-1.0.0';
  const norm = s => (s || '').toLowerCase().replace(/\benhanced\b/g, '').replace(/[^a-z0-9]/g, '');
  const PM_BUCKET = 215593132;
  const LOC_POSTMASTER = 4;
  const GAP = 600;                      // Bungie allows about 2 socket changes a second
  const READBACK_WAITS = [0, 1200, 2500]; // Bungie can answer the read back from a cache for a moment after a change
  const TOKEN_MIN = 2 * 60 * 1000;       // never start a sequence with under 2 minutes of sign-in left
  // the same rules the detail view uses for perk columns (index.html isPerkPlug), plus enhancement / crafting plugs
  const NOT_PERK_CAT = /masterwork|shader|ornament|tracker|memento|weapon\.mod|v400\.weapon\.mod|enhancement|enhancer|crafting|deepsight|catalyst|empty|transmog|weapon_level|level_tier/i;
  const NOT_PERK_TYPE = /masterwork|tracker|memento|ornament|shader|catalyst|weapon mod|^mod$/i;
  const ROLE = { trait: 'Trait', b: 'Barrel', m: 'Magazine', o: 'Origin', pick: 'Your pick', restore: 'Restore' };

  /* ===================== Bungie data ===================== */
  // GET /Destiny2/{type}/Profile/{id}/Item/{instanceId}/?components=300,305,307,310 -> one shape for the plan
  function liveFrom(resp, instanceId){
    const r = resp || {};
    const it = (r.item && r.item.data) || {};
    const sk = r.sockets && r.sockets.data, rp = r.reusablePlugs && r.reusablePlugs.data;
    const reusable = {};
    for (const k in ((rp && rp.plugs) || {})) reusable[k] = rp.plugs[k].map(p => ({ h: +p.plugItemHash, canInsert: p.canInsert !== false, enabled: p.enabled !== false }));
    return { id: String(it.itemInstanceId || instanceId || ''), hash: +it.itemHash || 0, charId: r.characterId ? String(r.characterId) : '',
      location: it.location || 0, bucket: +it.bucketHash || 0, sockets: ((sk && sk.sockets) || []).map(s => ({ h: +s.plugHash || 0, enabled: s.isEnabled !== false })),
      reusable, hasSockets: !!sk, hasPlugs: !!rp, src: 'bungie' };
  }
  // the same shape from the My Weapons scan (profile components 305 / 310): only for the preview, never for a write
  function fromScan(item){
    const sockets = [];
    for (const k in (item.cur || {})) sockets[+k] = { h: +item.cur[k], enabled: true };
    for (let k = 0; k < sockets.length; k++) if (!sockets[k]) sockets[k] = { h: 0, enabled: true };
    const reusable = {};
    for (const k in (item.rp || {})) reusable[k] = item.rp[k].map(p => ({ h: +p.plugItemHash, canInsert: p.canInsert !== false, enabled: p.enabled !== false }));
    return { id: String(item.id), hash: +item.hash, charId: item.charId ? String(item.charId) : '', location: item.postmaster ? LOC_POSTMASTER : item.charId ? 1 : 2,
      bucket: item.postmaster ? PM_BUCKET : 0, sockets, reusable, hasSockets: true, hasPlugs: !!item.rp, src: 'scan' };
  }

  /* ===================== eligibility ===================== */
  // a plug the app may insert: a weapon perk, no material cost, not a placeholder
  function plugCheck(def){
    if (!def) return { ok: false, code: 'nodef', why: 'Perk details could not be loaded' };
    const p = def.plug || {}, pc = p.plugCategoryIdentifier || '', t = def.itemTypeDisplayName || '';
    if (NOT_PERK_CAT.test(pc) || NOT_PERK_TYPE.test(t)) return { ok: false, code: 'notperk', why: 'Not a weapon perk (' + (t || pc) + '): only perks are changed here' };
    if (p.insertionMaterialRequirementHash || p.enabledMaterialRequirementHash) return { ok: false, code: 'paid', why: 'Selecting it costs materials in game, so the app does not do it' };
    if (p.isDummyPlug) return { ok: false, code: 'dummy', why: 'Placeholder plug' };
    return { ok: true };
  }

  /* ===================== perk columns from the manifest ===================== */
  // The weapon's "weapon perks" socket category (4241085061), keeping only sockets whose selected plug is a weapon perk
  // (never a mod, masterwork, tracker or empty socket). Labels like the detail view: Barrel / Magazine (or the weapon's
  // own word), Perk 1, Perk 2, Origin. Same classification on every page.
  const CAT_PERKS = 4241085061;
  function columns(def, defs, live){
    const cats = ((def && def.sockets) || {}).socketCategories || [];
    const idx = (cats.find(c => c.socketCategoryHash === CAT_PERKS) || {}).socketIndexes || [];
    const out = []; let traitN = 0;
    for (const i of idx){
      const h = ((live.sockets || [])[i] || {}).h, d = defs[h];
      const n = (d && d.displayProperties && d.displayProperties.name) || '';
      if (!d || !n || /^(empty|default|no )/i.test(n)) continue;
      const pc = plugCheck(d); if (!pc.ok && pc.code !== 'paid') continue;
      const t = (d.itemTypeDisplayName || '').replace(/^enhanced\s+/i, '');
      out.push({ socketIndex: i, label: /origin/i.test(t) ? 'Origin' : /trait/i.test(t) ? 'Perk ' + (++traitN) : (t || 'Perk') });
    }
    return out;
  }

  /* ===================== targets per activity ===================== */
  // item: the evaluation item (have, sel, hash, type...); ctx: the roll engine context; E: window.RollEngine
  function targets(item, ctx, E){
    if (!E || !item || item.tier === 6) return [];
    const r = E.rate(item, Object.assign({}, ctx, { profiles: Object.keys(E.PROFILES) }));
    const prep = E.prepare(r.borrowed || item.hash, ctx.wl, ctx.nameOf, ctx.typeOf);
    if (!prep) return [];
    const v = E.validate(prep, ctx.pool);
    const lab = k => prep.label[k] || (ctx.label ? ctx.label(k) : k);
    const out = [];
    for (const id of Object.keys(E.PROFILES)){
      const p = r.profiles[id]; if (!p) continue;
      const br = E.bestRolls(prep, v.recs, Object.assign({ id }, E.PROFILES[id]), item.have, 5);
      const rolls = br.rolls.filter(x => x.own).map((x, i) => {
        const want = [x.a, x.b].filter(Boolean).map(k => ({ key: k, role: 'trait', name: lab(k) }));
        // the most backed barrel / magazine / origin this copy has, when the curators listed one
        for (const c of ['b', 'm', 'o']){ const o = (x.cols[c] || []).find(o => o.own); if (o) want.push({ key: o.k, role: c, name: lab(o.k), optional: true }); }
        return { idx: i, traits: [x.a, x.b].filter(Boolean).map(lab), want, curators: x.n };
      });
      if (rolls.length) out.push({ id, label: p.label, mode: p.mode, conf: p.conf, curators: p.curators, fallback: !!p.fallback, borrowed: !!r.borrowed, rolls });
    }
    return out;
  }

  /* ===================== plan ===================== */
  /* want: [{ key, role?, name?, socketIndex?, plugHash?, optional? }]
     opts: { defs: {hash: definition}, perkSockets: [socketIndex], labels?: {socketIndex: 'Barrel'} } */
  function build(live, want, opts){
    opts = opts || {};
    const defs = opts.defs || {};
    const perk = (opts.perkSockets || []).map(Number);
    const nm = h => ((defs[h] || {}).displayProperties || {}).name || '';
    const kOf = h => norm(nm(h));
    const cur = i => ((live.sockets || [])[i] || {}).h || 0;
    const pl = h => ({ h: +h || 0, name: nm(h) || (h ? 'Unknown perk' : 'Empty') });
    const steps = [], used = new Set();
    const mk = (w, i, to, status, code, why) => ({ socketIndex: i, column: (opts.labels || {})[i] || (w.role ? ROLE[w.role] : '') || 'Perk', role: w.role || 'trait',
      want: w.name || nm(w.plugHash) || w.key, key: w.key, from: pl(i == null ? 0 : cur(i)), to: pl(to), status, code: code || '', why: why || '', optional: !!w.optional });
    const list = (want || []).map(w => Object.assign({}, w, { key: w.key || kOf(w.plugHash) }));
    // already selected: nothing to do for that perk (and its socket is taken)
    const pending = [];
    for (const w of list){
      const at = w.socketIndex != null ? (kOf(cur(+w.socketIndex)) === w.key ? +w.socketIndex : null) : perk.find(i => !used.has(i) && kOf(cur(i)) === w.key);
      if (at != null && at !== undefined && !used.has(at)){ used.add(at); steps.push(mk(w, at, cur(at), 'unchanged', 'same', 'Already selected')); continue; }
      pending.push(w);
    }
    // perks that fit fewer sockets first, so two perks never compete for the same socket
    for (const w of pending) w.cands = w.socketIndex != null ? [+w.socketIndex] : perk.filter(i => (live.reusable[i] || []).some(p => kOf(p.h) === w.key));
    pending.sort((a, b) => a.cands.length - b.cands.length);
    for (const w of pending){
      const i = w.cands.find(x => !used.has(x));
      if (i == null){ steps.push(mk(w, null, 0, 'missing', 'notown', 'This copy does not have ' + (w.name || w.key) + ' in any perk column')); continue; }
      used.add(i);
      if (!perk.includes(i)){ steps.push(mk(w, i, w.plugHash || 0, 'blocked', 'notperksocket', 'Not a perk column: the app only changes perks')); continue; }
      const sock = (live.sockets || [])[i];
      if (!sock){ steps.push(mk(w, i, w.plugHash || 0, 'blocked', 'nosocket', 'Bungie did not send this socket')); continue; }
      if (!sock.enabled){ steps.push(mk(w, i, w.plugHash || 0, 'blocked', 'disabled', 'This socket is disabled on this copy')); continue; }
      const opt = (live.reusable[i] || []).filter(p => kOf(p.h) === w.key);
      if (!opt.length){ steps.push(mk(w, i, w.plugHash || 0, 'missing', 'notown', 'This copy cannot select ' + (w.name || w.key) + ' in this column')); continue; }
      const good = p => p.canInsert && p.enabled && plugCheck(defs[p.h]).ok;
      const enh = p => /enhanced/i.test((defs[p.h] || {}).itemTypeDisplayName || '');
      const pick = opt.find(p => p.h === +w.plugHash && good(p)) || opt.find(p => good(p) && enh(p)) || opt.find(good);
      if (!pick){
        const o = opt[0], pc = plugCheck(defs[o.h]);
        const why = !pc.ok ? pc.why : !o.canInsert ? 'Bungie says this perk cannot be selected on this copy right now' : 'Bungie says this perk is not enabled on this copy';
        steps.push(mk(w, i, o.h, 'blocked', !pc.ok ? pc.code : !o.canInsert ? 'cannotinsert' : 'notenabled', why)); continue;
      }
      // reversible: the perk selected now must be selectable again afterwards, for free
      const back = (live.reusable[i] || []).find(p => p.h === cur(i));
      if (cur(i) && (!back || !back.canInsert || !back.enabled || !plugCheck(defs[cur(i)]).ok)){
        steps.push(mk(w, i, pick.h, 'blocked', 'irreversible', 'Bungie does not list the current perk (' + (nm(cur(i)) || 'unknown') + ') as selectable again, so this change might not be reversible')); continue;
      }
      steps.push(mk(w, i, pick.h, 'apply', '', ''));
    }
    steps.sort((a, b) => (a.socketIndex == null ? 99 : a.socketIndex) - (b.socketIndex == null ? 99 : b.socketIndex));
    const apply = steps.filter(s => s.status === 'apply');
    const manual = steps.filter(s => s.status === 'blocked' || (s.status === 'missing' && !s.optional));
    return { v: VERSION, id: live.id, hash: live.hash, charId: live.charId, src: live.src, steps, apply: apply.length, manual: manual.length,
      optimal: !apply.length && !manual.length, sig: sig(live, steps) };
  }
  // what the player confirmed: same copy, same character, same before and after for every socket
  function sig(live, steps){ return [live.id, live.hash, live.charId].concat(steps.map(s => s.socketIndex + ':' + s.from.h + '>' + s.to.h + ':' + s.status)).join('|'); }

  /* ===================== account and copy checks ===================== */
  /* exp: { enabled (the opt-in setting), id, hash, signedIn, accountOk (ticket live and same owner as when confirmed), tokenLeft (ms) } */
  function checkContext(live, exp){
    const no = (code, why) => ({ ok: false, code, why });
    if (exp.enabled === false) return no('off', 'Apply god perks is off in this browser. Nothing was sent.');
    if (!exp.signedIn) return no('signin', 'Sign in with Bungie first. Nothing was changed.');
    if (!exp.accountOk) return no('account', 'The signed-in account changed. Nothing was changed. Open the weapon again from My Weapons.');
    if (exp.tokenLeft != null && exp.tokenLeft < TOKEN_MIN) return no('token', 'Your sign-in ends in under 2 minutes. Sign in again, then retry. Nothing was changed.');
    if (!live) return no('nodata', 'Bungie did not send this copy. Nothing was changed.');
    if (String(live.id) !== String(exp.id) || (live.hash && +live.hash !== +exp.hash)) return no('mismatch', 'Bungie answered for a different item. Nothing was changed.');
    if (!live.hasSockets || !live.hasPlugs) return no('nodata', 'Bungie did not send this copy\'s perks. Nothing was changed.');
    if (live.bucket === PM_BUCKET || live.location === LOC_POSTMASTER) return no('postmaster', 'This copy is in the Postmaster. Pull it to a character first, then try again.');
    if (!live.charId) return no('vault', 'This copy is in the vault. Perk changes are only sent for a copy on a character: use Pull to character first, then try again.');
    return { ok: true };
  }

  /* ===================== errors ===================== */
  function classify(e){
    const m = String((e && e.message) || e || '');
    // the app itself stopped the change before anything reached Bungie (read only page, or in-game changes disabled): never "Bungie refused"
    if (e && e.readonly) return { code: 'blocked', why: /^In-game changes are /.test(m) ? m : m || 'In-game changes are disabled. No changes were sent to Bungie.' };
    // an unreadable answer (a gateway page): the change may have landed, so it is never reported as Bungie refusing it
    if (e && e.ambiguous && !/timed out|timeout|aborted|Could not download/i.test(m)) return { code: 'network', why: 'The answer from Bungie was lost or unreadable. It may have landed: nothing is resent.' };
    // the app's own refusal before sending says so itself (05M Phase 2A): same code as before, without "Bungie refused"
    if (e && e.stale && /Nothing was sent/.test(m)) return { code: 'bungie', why: m };
    if (/thrott|too many|too quickly|try again/i.test(m)) return { code: 'rate', why: 'Bungie is limiting requests right now. Wait a minute, then retry.' };
    if (/timed out|timeout|aborted/i.test(m)) return { code: 'timeout', why: 'Bungie did not answer in time. The app reads the weapon again before anything else is sent.' };
    if (/Could not download|network|failed to fetch/i.test(m)) return { code: 'network', why: 'Could not reach Bungie (network). Check the connection, then retry.' };
    if (/sign in|unauthori[sz]ed|token|webauth/i.test(m)) return { code: 'auth', why: 'Bungie refused the sign-in. Sign in again, then retry.' };
    if (/orbit|social|activity|not allowed|notintower|location/i.test(m)) return { code: 'context', why: 'Bungie refused: perk changes only work while the character is in orbit, a social space, or offline.' };
    return { code: 'bungie', why: 'Bungie refused the change: ' + m };
  }

  /* ===================== execute ===================== */
  // one run per weapon copy at a time (other copies and other controls stay usable)
  const running = new Set();
  const MIN_SPACING = 500;   // Bungie allows about 2 socket changes a second: space the starts, never a fixed sleep
  /* confirmed: { plan (as shown when the player confirmed), want, opts, pre? (the state the player saw, used instead of a
     fresh read for a single explicit perk click), single? (one socket the player clicked: rebuilt from that state and sent
     only if it is still that exact, eligible change) }
     io: { read(): Promise<live>, insert(step, plan): Promise<Bungie answer>, context(live): {ok, code, why}, sleep(ms),
           stage?(name, info): progress for the page (validating, applying, verifying, done), waits?, spacing? } */
  async function execute(confirmed, io){
    const rep = { v: VERSION, code: '', why: '', applied: [], unchanged: [], failed: [], unverified: [], notTried: [], manual: [], before: null, after: null, plan: null, calls: 0, reads: 0, t: { bungie: 0, total: 0, app: 0 } };
    const key = String((confirmed.plan && confirmed.plan.id) || (confirmed.pre && confirmed.pre.id) || '');
    if (running.has(key)){ rep.code = 'busy'; rep.why = 'A perk change for this weapon is already running.'; return rep; }
    running.add(key);
    const t0 = Date.now();
    const sleep = io.sleep || (ms => new Promise(r => setTimeout(r, ms)));
    const spacing = io.spacing != null ? io.spacing : MIN_SPACING, waits = io.waits || READBACK_WAITS;
    const stage = (s, x) => { try { if (io.stage) io.stage(s, x || {}); } catch (e){ /* progress display only */ } };
    const timed = async fn => { const a = Date.now(); try { return await fn(); } finally { rep.t.bungie += Date.now() - a; } };
    const read = async () => { rep.reads++; return timed(() => io.read()); };
    try {
      // 1. authoritative state before the first write (or, for one explicit click, the state the player just saw)
      stage('validating');
      let live;
      if (confirmed.pre) live = confirmed.pre;
      else { try { live = await read(); } catch (e){ const c = classify(e); rep.code = c.code; rep.why = c.why + ' Nothing was changed.'; return rep; } }
      const c0 = io.context(live); if (!c0.ok){ rep.code = c0.code; rep.why = c0.why; return rep; }
      const plan = build(live, confirmed.want, confirmed.opts);
      rep.plan = plan; rep.before = live.sockets.map(s => s.h);
      if (confirmed.single){
        // a single click: only that socket, only that plug, only if it is still a free, eligible change
        const s = plan.steps[0];
        if (!s || s.status !== 'apply'){
          rep.unchanged = plan.steps.filter(x => x.status === 'unchanged'); rep.manual = plan.steps.filter(x => x.status === 'blocked' || x.status === 'missing');
          rep.code = s && s.status === 'unchanged' ? 'optimal' : 'manual';
          rep.why = s && s.status === 'unchanged' ? 'Already selected. Nothing was sent.' : ((s && s.why) || 'Not a change the app can make') + '. Nothing was sent.';
          return rep;
        }
      } else if (!confirmed.plan || plan.sig !== confirmed.plan.sig){ rep.code = 'stale'; rep.why = 'This copy changed since you confirmed (Bungie shows different perks or options now). Nothing was changed. Check the updated plan and confirm again.'; return rep; }
      rep.unchanged = plan.steps.filter(s => s.status === 'unchanged');
      rep.manual = plan.steps.filter(s => s.status === 'blocked' || s.status === 'missing');
      const todo = plan.steps.filter(s => s.status === 'apply');
      if (!todo.length){ rep.code = plan.manual ? 'manual' : 'optimal'; rep.why = plan.manual ? 'Nothing the app can change: see the manual steps.' : 'Already selected. Nothing to apply.'; return rep; }
      // Bungie's own answer to a change carries the item: when it is this copy and shows the perk, that is the read back.
      // Otherwise (or when it shows the old perk, which can be a cache) the copy is read again, up to 3 times.
      // Accepted only when the answer itself names this exact copy (instance id and weapon hash in its own item data,
      // never filled in from what we expected) and carries its socket list. Anything less: a separate read back.
      const fromAnswer = ans => {
        const it = ans && ans.item, d = it && it.item && it.item.data, sk = it && it.sockets && it.sockets.data;
        if (!d || !sk || !Array.isArray(sk.sockets) || !sk.sockets.length) return null;
        if (String(d.itemInstanceId || '') !== String(live.id) || +d.itemHash !== +live.hash) return null;
        const lv = liveFrom(it, '');
        return lv.sockets.length === live.sockets.length ? lv : null;
      };
      const readBack = async (want, prev) => {
        let last = null;
        for (const w of waits){
          if (w) await sleep(w);
          last = await read();
          const h = (last.sockets[want.socketIndex] || {}).h;
          if (h === want.to.h || h !== prev) return last;
        }
        return last;
      };
      let lastStart = 0;
      for (let n = 0; n < todo.length; n++){
        const s = Object.assign({}, todo[n]);
        const rest = () => todo.slice(n + 1).map(x => Object.assign({}, x, { status: 'nottried' }));
        const wait = lastStart ? spacing - (Date.now() - lastStart) : 0;
        if (wait > 0) await sleep(wait);
        const cx = io.context(live);
        if (!cx.ok){ rep.code = cx.code; rep.why = cx.why.replace('Nothing was changed.', 'Stopped before the remaining changes.').replace('Nothing was sent.', 'Stopped before the remaining changes.'); rep.notTried = todo.slice(n).map(x => Object.assign({}, x, { status: 'nottried' })); break; }
        const prev = (live.sockets[s.socketIndex] || {}).h;
        let err = null, ans = null;
        stage('applying', { step: s, n: n + 1, of: todo.length });
        lastStart = Date.now();
        try { rep.calls++; ans = await timed(() => io.insert(s, plan)); } catch (e){ err = e; }
        // refused in the app, before anything reached Bungie: there is nothing to read back, and nothing is unconfirmed
        if (err && (err.readonly || err.held) && !err.reached && !err.ambiguous){ rep.calls--; rep.code = 'blocked'; rep.why = err.message; rep.notTried = todo.slice(n).map(x => Object.assign({}, x, { status: 'nottried' })); break; }
        // 2. verify: Bungie's answer for this copy, else read the exact copy back
        stage('verifying', { step: s, n: n + 1, of: todo.length });
        let after = !err ? fromAnswer(ans) : null;
        if (after && (after.sockets[s.socketIndex] || {}).h !== s.to.h) after = null;   // the answer shows something else: read
        s.verified = after ? 'answer' : 'read';
        if (!after){
          try { after = await readBack(s, prev); }
          catch (e){ s.status = 'unverified'; s.why = (err ? classify(err).why + ' ' : '') + 'Could not read the copy back to check it. Refresh before trying again.'; rep.unverified.push(s); rep.notTried = rest(); rep.code = 'unverified'; rep.why = 'Stopped: the last change could not be confirmed.'; break; }
        }
        const now = (after.sockets[s.socketIndex] || {}).h;
        const others = after.sockets.findIndex((x, i) => i !== s.socketIndex && live.sockets[i] && x.h !== live.sockets[i].h);
        if (now === s.to.h){
          s.status = 'applied'; s.why = err ? 'Bungie reported an error, but the copy now shows this perk' : s.verified === 'answer' ? 'Confirmed by Bungie for this copy' : 'Read back from Bungie';
          rep.applied.push(s); live = after;
          if (others >= 0){ rep.code = 'unexpected'; rep.why = 'Stopped: another socket on this copy changed while applying (socket ' + others + '). Check the weapon in game.'; rep.notTried = rest(); break; }
          continue;
        }
        const ce = err ? classify(err) : null;
        // no answer in time: the outcome is unknown until Bungie shows it, so nothing more is sent
        if (ce && (ce.code === 'timeout' || ce.code === 'network') && now === prev){ s.status = 'unverified'; s.code = ce.code; s.why = ce.why; rep.unverified.push(s); rep.code = 'unverified'; rep.why = 'Stopped: Bungie did not confirm the change and the copy still reads ' + (s.from.name || 'the old perk') + '. Refresh before trying again.'; rep.notTried = rest(); live = after; break; }
        if (ce){ s.status = 'failed'; s.code = ce.code; s.why = ce.why; rep.failed.push(s); rep.code = n ? 'partial' : ce.code; rep.why = ce.why; rep.notTried = rest(); live = after; break; }
        if (now === prev){ s.status = 'unverified'; s.why = 'Bungie accepted the change, but the copy still reads ' + (s.from.name || 'the old perk') + '. It can take a minute to show: refresh before trying again.'; rep.unverified.push(s); rep.code = 'unverified'; rep.why = 'Stopped: a change could not be confirmed.'; rep.notTried = rest(); live = after; break; }
        s.status = 'failed'; s.code = 'mismatch'; s.why = 'The copy now shows an unexpected perk (' + now + ')'; rep.failed.push(s); rep.code = 'mismatch'; rep.why = 'Stopped: the copy shows something other than what was sent. Check the weapon in game.'; rep.notTried = rest(); live = after; break;
      }
      rep.after = live.sockets.map(x => x.h); rep.live = live;
      if (!rep.code) rep.code = 'done';
      if (rep.code === 'done') rep.why = 'Applied and confirmed by Bungie: ' + rep.applied.length + ' change' + (rep.applied.length === 1 ? '' : 's') + '.';
      return rep;
    } finally { running.delete(key); rep.t.total = Date.now() - t0; rep.t.app = rep.t.total - rep.t.bungie; stage('done', { rep }); }
  }
  const busy = id => id == null ? running.size > 0 : running.has(String(id));

  // the perks this copy had before, for the sockets the app changed (offered only when they are still free to select)
  function restoreWant(rep){ return (rep.applied || []).map(s => ({ key: norm(s.from.name), socketIndex: s.socketIndex, plugHash: s.from.h, role: 'restore', name: s.from.name })); }
  // what is left of the confirmed roll after a stop: the same wanted perks, rebuilt from a fresh read
  function manualText(step, weapon){
    if (step.status === 'missing') return step.why + '.';
    return 'In game: open ' + weapon + ', select ' + step.want + (step.column ? ' in the ' + step.column + ' column' : '') + '.' + (step.why ? ' (' + step.why + ')' : '');
  }

  /* ===================== presentation (strings only) ===================== */
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const STATUS = { apply: ['Will change', 'go'], unchanged: ['Already selected', 'same'], blocked: ['Manual', 'man'], missing: ['Not on this copy', 'miss'],
    applied: ['Applied', 'ok'], failed: ['Failed', 'bad'], unverified: ['Unconfirmed', 'warn'], nottried: ['Not tried', 'skip'] };
  const CONF = { high: 'High', medium: 'Medium', low: 'Low', none: 'None' };
  // one row per socket, stacked (the side column is narrow): column and status, then before -> after, then why
  function rowsHtml(steps){
    return '<ul class="aplist">' + steps.map(s => {
      const st = STATUS[s.status] || [s.status, ''];
      const chg = s.status === 'unchanged' ? '<span class="apfrom">' + esc(s.from.name) + '</span>'
        : (s.socketIndex == null ? '' : '<span class="apfrom">' + esc(s.from.name) + '</span> <span class="aparr" aria-label="to">→</span> ') + '<span class="apto">' + esc(s.status === 'missing' ? s.want : (s.to.name || s.want)) + '</span>';
      return '<li class="ap-' + st[1] + '" data-apsock="' + (s.socketIndex == null ? '' : s.socketIndex) + '"><div class="aphead"><span class="apcol">' + esc(s.column) + (s.optional && s.status !== 'unchanged' ? ' (optional)' : '') + '</span>' +
        '<span class="apst">' + st[0] + '</span></div><div class="apchg">' + chg + '</div>' + (s.why && s.status !== 'unchanged' ? '<div class="apwhy">' + esc(s.why) + '</div>' : '') + '</li>';
    }).join('') + '</ul>';
  }
  const STAGE = { validating: 'Validating with Bungie…', applying: 'Applying', verifying: 'Verifying with Bungie…' };
  const secs = ms => (ms / 1000).toFixed(ms < 10000 ? 1 : 0) + ' s';
  /* view: { targets, act, roll, phase: pick | review | running | report | checked, plan, rep, weapon, where, signedIn, custom,
     note, restore, stage: {name, n, of, step}, explain: [why the full roll can't be applied], possible: best possible roll
     text, ids (false in popups: controls are found by data-ap, so two panels never clash) } */
  function panelHtml(view){
    const t = (view.targets || []).find(x => x.id === view.act) || (view.targets || [])[0];
    const id = k => view.ids === false ? '' : ' id="' + k + '"';
    const btn = (k, cls, label, extra) => '<button class="ghost' + (cls ? ' ' + cls : '') + '"' + id('ap' + k[0].toUpperCase() + k.slice(1)) + ' data-ap="' + k + '"' + (extra || '') + '>' + label + '</button>';
    const running = view.phase === 'running';
    let h = '<div class="apbox"' + id('apBox') + ' data-apbox="' + esc(view.itemId || '') + '"><div class="dim-lbl">Apply god perks</div>';
    const explain = (view.explain || []).length ? '<ul class="apwhyno">' + view.explain.map(x => '<li>' + esc(x) + '</li>').join('') + '</ul>' : '';
    if (!view.custom && !(view.targets || []).length) return h + '<div class="apnote">No recommended roll this copy can select. Nothing to apply.</div>' + explain + '</div>';
    if (!view.custom){
      h += '<label class="aprow">Activity <select' + id('apAct') + ' data-ap="act"' + (running ? ' disabled' : '') + '>' + view.targets.map(x => '<option value="' + esc(x.id) + '"' + (t && x.id === t.id ? ' selected' : '') + '>' + esc(x.label) + ' · ' + (CONF[x.conf] || x.conf) + ' confidence</option>').join('') + '</select></label>';
      if (t && t.rolls.length > 1) h += '<label class="aprow">Roll <select' + id('apRoll') + ' data-ap="roll"' + (running ? ' disabled' : '') + '>' + t.rolls.map((r, i) => '<option value="' + i + '"' + (i === (view.roll || 0) ? ' selected' : '') + '>' + (i ? 'Alternative ' + i : 'Best') + ': ' + esc(r.traits.join(' + ')) + ' (' + r.curators + ' curator' + (r.curators === 1 ? '' : 's') + ')</option>').join('') + '</select></label>';
      if (t) h += '<div class="apconf">Confidence: <b>' + (CONF[t.conf] || t.conf) + '</b> · ' + t.curators + ' curator' + (t.curators === 1 ? '' : 's') + ' rated this weapon for ' + esc(t.label) + (t.fallback ? ' · general picks used for this activity' : '') + (t.borrowed ? ' · picks from another version of this weapon' : '') + (t.rolls.length > 1 ? ' · ' + (t.rolls.length - 1) + ' alternative roll' + (t.rolls.length > 2 ? 's' : '') + ' available' : '') + '</div>';
      if (t && t.conf === 'low') h += '<div class="apnote">Low confidence: few curators rated this weapon for this activity. Review the change before applying it.</div>';
    } else h += '<div class="apconf">Your own picks from the perk grid</div>';
    if (view.possible) h += '<div class="apconf">' + esc(view.possible) + '</div>';
    h += explain;
    const plan = view.phase === 'report' && view.rep ? null : view.plan;
    if (view.restore) h += '<div class="apnote">Restore the perks this copy had before the last change.</div>';
    if (plan){
      h += (view.phase === 'review' || running || view.phase === 'checked' ? '<div class="apfresh">Checked with Bungie just now for this exact copy</div>' : '<div class="apfresh dim-lbl">Now = selected on this copy. After = the recommended roll. From your last read: Bungie is checked again before any change.</div>') + rowsHtml(plan.steps);
      if (plan.optimal) h += '<div class="apnote ok">Already selected on this copy. Nothing to apply.</div>';
      else if (!plan.apply) h += '<div class="apnote">Nothing here can be changed by the app. Do it in game:</div>';
      const man = plan.steps.filter(s => s.status === 'blocked' || (s.status === 'missing' && !s.optional));
      if (man.length) h += '<ul class="apman">' + man.map(s => '<li>' + esc(manualText(s, view.weapon)) + '</li>').join('') + '</ul>';
    }
    if (view.move) h += view.move;
    h += '<ul class="apreq"><li>Copy on a character (not in the vault or Postmaster)</li><li>Character in orbit, a social space, or offline</li><li>Free perk switches only: nothing crafted, enhanced, bought, unlocked, moved or equipped</li></ul>';
    if (view.stage && (running || view.busy)){
      const st = view.stage, s = st.step;
      h += '<div class="apstage" role="status" aria-live="polite"><span class="apspin" aria-hidden="true"></span>' + esc(st.name === 'applying' && s ? 'Applying ' + st.n + ' of ' + st.of + ': ' + (s.to.name || s.want) + '…' : st.name === 'verifying' && s ? 'Verifying with Bungie: ' + (s.to.name || s.want) + '…' : STAGE[st.name] || 'Working…') + '</div>';
    }
    if (view.note) h += '<div class="apnote ' + (view.noteErr ? 'err' : '') + '" role="status">' + esc(view.note) + '</div>';
    if (view.phase === 'pick' && plan && plan.apply) h += btn('review', 'apply', 'Review ' + plan.apply + ' recommended change' + (plan.apply === 1 ? '' : 's') + '…', view.signedIn && !view.busy ? '' : ' disabled title="' + (view.signedIn ? 'Checking…' : 'Sign in with Bungie first') + '"');
    if (view.phase === 'review' && plan){
      h += '<div class="apconfirm"><b>Confirm</b>: change ' + plan.apply + ' perk' + (plan.apply === 1 ? '' : 's') + ' on <b>' + esc(view.weapon) + '</b> <span class="dim-lbl">(copy …' + esc(String(plan.id).slice(-6)) + (view.where ? ', ' + esc(view.where) : '') + ')</span>. Only the rows marked Will change are sent.</div>';
      h += plan.apply ? btn('go', 'apply apgo', 'Apply ' + plan.apply + ' perk change' + (plan.apply === 1 ? '' : 's')) : '';
      h += btn('cancel', '', 'Cancel');
    }
    if (view.phase === 'checked') h += btn('cancel', '', 'Back');
    if (running) h += btn('go', 'apply', 'Applying…', ' disabled aria-busy="true"');
    if (view.phase === 'report' && view.rep) h += reportHtml(view, btn);
    return h + '</div>';
  }
  function reportHtml(view, btn){
    const r = view.rep;
    const all = [].concat(r.applied, r.unchanged, r.failed, r.unverified, r.notTried, r.manual).sort((a, b) => (a.socketIndex == null ? 99 : a.socketIndex) - (b.socketIndex == null ? 99 : b.socketIndex));
    const cnt = (n, w) => n ? '<span>' + n + ' ' + w + '</span>' : '';
    let h = '<div class="aprep ap-' + (r.code === 'done' ? 'ok' : r.applied.length ? 'warn' : 'bad') + '" role="status"><b>' + esc(r.why || r.code) + '</b><div class="apcounts">' +
      cnt(r.applied.length, 'applied') + cnt(r.unchanged.length, 'unchanged') + cnt(r.failed.length, 'failed') + cnt(r.unverified.length, 'unconfirmed') + cnt(r.notTried.length, 'not tried') + cnt(r.manual.length, 'manual') +
      (r.t && r.t.total ? '<span class="aptime" title="Time waiting for Bungie, and time the app spent">Bungie ' + secs(r.t.bungie) + ' · app ' + secs(Math.max(0, r.t.app)) + '</span>' : '') + '</div></div>';
    if (all.length) h += rowsHtml(all);
    const left = [].concat(r.failed, r.unverified, r.notTried, r.manual.filter(s => s.status === 'blocked'));
    if (left.length) h += '<div class="dim-lbl">Safe manual fallback</div><ul class="apman">' + left.map(s => '<li>' + esc(manualText(s, view.weapon)) + '</li>').join('') + '</ul>';
    if (view.canRetry) h += btn('retry', 'apply', 'Check again and retry the rest…');
    if (view.canRestore) h += btn('restore', '', 'Restore previous perks…');
    h += btn('done', '', 'Done');
    return h;
  }

  const api = { VERSION, GAP, MIN_SPACING, TOKEN_MIN, PM_BUCKET, CAT_PERKS, norm, liveFrom, fromScan, plugCheck, columns, targets, build, sig, checkContext, classify, execute, busy, restoreWant, manualText, panelHtml, rowsHtml, STATUS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.ApplyPlan = api;
})(typeof window !== 'undefined' ? window : this);
