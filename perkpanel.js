/* Shared Apply god perks panel and perk switching (Task 03A). window.PerkPanel, loaded on every page after applyplan.js.
   One implementation for every owned weapon surface: the My Weapons detail view mounts it, and the roll card (stream.js:
   Vault, Characters, All + vault, Postmaster, Activity) mounts it from its "Review recommended perks" button. It also
   runs the single perk buttons of the roll card, so every weapon perk change goes through the same checks.

   Rules (unchanged from PR 3, now everywhere):
   - Off unless the player turned it on (Settings, General: localStorage applyPerks = '1'). Every path checks it, the
     write call included.
   - Only copies read from the signed-in account; the account, the sign-in and the copy are checked again before every
     write (ApplyPlan.checkContext). Never moves, equips, locks or buys anything; vault and Postmaster copies get a note
     and the page's own explicit Move buttons.
   - Free, selectable, reversible weapon perks only (ApplyPlan.build). Success only when Bungie shows the perk on this
     copy: its answer to the change, else a read of the copy (ApplyPlan.execute).
   - Bounded waits: reads give up after 15 s, changes after 20 s; a change with no answer is Unconfirmed and the copy is
     read again before anything else is sent.
   After a verified change the copy is re-rated where it is (host.reEvaluate), never with a full inventory scan. */
(function (){
  'use strict';
  const A = () => window.ApplyPlan;
  const TIMEOUT = { read: 15000, write: 20000 };
  const blocked = () => (typeof window !== 'undefined' && window.gameWritesBlocked) || '';   // a server side restriction (staging): nothing can be sent
  const on = () => { if (blocked()) return false; try { return localStorage.getItem('applyPerks') === '1'; } catch (e){ return false; } };
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const nrm = s => A().norm(s);

  /* ===================== state per copy ===================== */
  const S = new Map();
  const fresh = id => ({ id, act: null, roll: 0, phase: 'pick', plan: null, want: null, rep: null, note: '', noteErr: false, custom: false, restore: false,
    confirmed: null, busy: false, canRetry: false, canRestore: false, lastWant: null, stage: null, targets: null, tkey: '' });
  const st = id => { id = String(id); if (!S.has(id)) S.set(id, fresh(id)); return S.get(id); };
  function reset(id){ const s = S.get(String(id)); if (s && s.busy) return; S.set(String(id), fresh(String(id))); }

  /* ===================== recommendations on any page ===================== */
  // My Weapons has its lists loaded (v2ctx). Other pages use the copy of the owned weapons' recommendations that the My
  // Weapons scan saves (IndexedDB wlSlim): the same parsed lists, so the same targets and the same evaluation.
  let slimJob = null;
  async function ctxFor(hash){
    if (typeof window.v2ctx === 'function' && window.state && state.wl) return { ctx: window.v2ctx() };
    if (typeof v2ctx === 'function' && typeof state === 'object' && state && state.wl) return { ctx: v2ctx() };
    if (!window.RollEngine || !RollEngine.enabled()) return { why: 'The Simple rating method is on (Settings, Weapon Recommendations, Advanced), so there are no recommended rolls to apply.' };
    if (!slimJob) slimJob = (typeof cacheGet === 'function' ? cacheGet('wlSlim') : Promise.resolve(null)).catch(() => null);
    const slim = await slimJob;
    if (!slim || !slim.wl || !slim.wl.good) return { why: 'Stale or incomplete data: the recommendations are not saved in this browser yet. Open My Weapons once, its scan saves them for every page.' };
    if (slim.covered && !slim.covered.includes(+hash)) return { why: 'Stale or incomplete data: this weapon came in after the last My Weapons scan, so its recommendations are not saved yet. Open My Weapons to rate it.' };
    const defs = (typeof state === 'object' && state && state.defs) || {};
    const nameOf = h => (defs[h] || {}).n || '', typeOf = h => (defs[h] || {}).t || '';
    const base = n => nrm((n || '').replace(/\s*\((adept|timelost|harrowed|baroque)\)\s*$/i, ''));
    if (!slim.sib){ const m = new Map(); for (const h of slim.wl.good.keys()){ const d = defs[h]; if (d){ const k = base(d.n); (m.get(k) || m.set(k, []).get(k)).push(h); } } slim.sib = m; }
    const ats = (slim.info || []).map(l => l.at).filter(Boolean);
    return { age: slim.at, ctx: { wl: slim.wl, nameOf, typeOf, fresh: (slim.info || []).filter(l => l.at).map(l => l.name + ' ' + new Date(l.at).toLocaleDateString()).join(', '),
      freshAt: ats.length ? Math.min(...ats) : 0, siblings: it => (slim.sib.get(base(it.name)) || []).filter(h => h !== it.hash) } };
  }
  function forgetLists(){ slimJob = null; }

  /* ===================== the panel ===================== */
  /* host: { item: { id, hash, name, type, tier, charId, postmaster, cur: {socket: hash}, rp: {socket: [{plugItemHash, canInsert,
     enabled}]}, have: Set, sel: Set }, defs (full plug definitions, filled as needed), columns [{socketIndex, label}], ctx | null,
     ctxWhy, evalItem() (the item the roll engine rates), first (activity to show first), own() (copy read from the
     signed-in account), where (location text), move (html of the page's own Move buttons), possible (best possible roll
     text), ids (false in popups), reEvaluate(rep) (refresh this copy's verdict where it is), after(rep) } */
  function targetsOf(host, s){
    if (!host.ctx || !window.RollEngine) return [];
    const it = host.item;
    const key = it.id + '|' + [...(it.have || [])].sort().join(',') + '|' + [...(it.sel || [])].sort().join(',') + '|' + ((host.ctx.wl && host.ctx.wl.sources) || []).join(',');
    if (s.tkey === key && s.targets) return s.targets;
    let t = [];
    try { t = A().targets(host.evalItem(), host.ctx, RollEngine); } catch (e){ console.warn('apply targets', e); }
    s.tkey = key; s.targets = t;
    return t;
  }
  function firstAct(host, t){
    const pref = ((window.WeaponEval && WeaponEval.prefs().activities) || []).find(a => t.some(x => x.id === a));
    return pref || (host.first && t.some(x => x.id === host.first) ? host.first : t[0] && t[0].id) || null;
  }
  const wantNow = (s) => {
    if (s.custom || s.restore) return s.want;
    const t = (s.targets || []).find(x => x.id === s.act); if (!t) return null;
    return (t.rolls[s.roll] || t.rolls[0]).want;
  };
  const optsOf = host => ({ defs: host.defs, perkSockets: host.columns.map(c => c.socketIndex), labels: Object.fromEntries(host.columns.map(c => [c.socketIndex, c.label])) });
  // why the full recommended roll can't be applied, in plain words (never a silent omission)
  function explain(host, s, plan, targets){
    const out = [], it = host.item;
    if (!host.ctx && host.ctxWhy) out.push(host.ctxWhy);
    if (it.postmaster) out.push('Weapon must be moved first: this copy is in the Postmaster. Pull it to a character with the Move buttons. Nothing moves on its own.');
    else if (!it.charId) out.push('Weapon must be moved first: this copy is in the vault. Move it to a character with the Move buttons, then review. Nothing moves on its own.');
    if (host.ctx && !targets.length) out.push('No recommended roll fits this copy: the recommended perks are missing on this copy, or no curator rated this weapon.');
    const t = targets.find(x => x.id === s.act);
    if (t && (t.conf === 'none')) out.push('Insufficient recommendation confidence for ' + t.label + '.');
    if (plan){
      for (const x of plan.steps){
        if (x.status === 'missing' && !x.optional) out.push('Missing perk on this copy: ' + x.want + '.');
        else if (x.status === 'blocked'){
          if (x.code === 'paid') out.push('Requires materials or enhancement: ' + x.want + ' (the app only makes free changes).');
          else if (x.code === 'notperksocket' || x.code === 'notperk' || x.code === 'nosocket' || x.code === 'disabled') out.push('Unsupported socket for ' + x.want + ': ' + x.why + '.');
          else if (x.code === 'irreversible') out.push('Not confirmed reversible: ' + x.want + '. ' + x.why + '.');
          else out.push(x.want + ': ' + x.why + '.');
        }
      }
    }
    return out;
  }
  function html(host){
    const it = host.item; if (!it || !A()) return '';
    const s = st(it.id);
    const box = inner => '<div class="apbox"' + (host.ids === false ? '' : ' id="apBox"') + '><div class="dim-lbl">Apply god perks</div>' + inner + '</div>';
    if (blocked()) return box('<div class="apnote">' + esc(blocked()) + ' Recommendations stay available.</div>');
    if (!on()) return box('<div class="apnote">In-game changes are off for this account, so perk changes are not offered. Recommendations stay available.</div>');
    if (!host.own()) return box((s.rep && s.rep.why ? '<div class="apnote err" role="status">' + esc(s.rep.why) + '</div>' : '') + '<div class="apnote">' +
      (typeof auth === 'object' && auth.valid() ? 'Stale or incomplete data: read your own inventory again (Rescan or ↻) to apply perks to this copy.' : 'Sign in with Bungie to apply perks to your own copies.') + '</div>');
    const targets = targetsOf(host, s);
    if (!s.act || !targets.some(x => x.id === s.act)) s.act = firstAct(host, targets);
    const want = wantNow(s);
    if (s.phase === 'pick') s.plan = want ? A().build(A().fromScan(it), want, optsOf(host)) : null;
    return A().panelHtml({ targets, act: s.act, roll: s.roll, phase: s.phase, plan: s.plan, rep: s.rep, weapon: it.name, where: host.where, signedIn: typeof auth === 'object' && auth.valid(),
      custom: s.custom, restore: s.restore, note: s.note, noteErr: s.noteErr, canRetry: s.canRetry, canRestore: s.canRestore, stage: s.stage, busy: s.busy,
      explain: explain(host, s, s.phase === 'report' ? null : s.plan, targets), possible: host.possible || '', move: !it.charId || it.postmaster ? host.move || (typeof window.rollMoveBar === 'function' ? window.rollMoveBar(it.id) : '') : ''   /* 05H hotfix: the Move buttons (one click each, nothing moves on its own), then review */, ids: host.ids, itemId: it.id });
  }
  // every mounted panel for this copy (the detail view and a popup can both show it)
  const mounts = id => [...document.querySelectorAll('[data-apmount="' + (window.CSS && CSS.escape ? CSS.escape(String(id)) : id) + '"]')].filter(el => el.__host);
  function draw(el){ const host = el.__host; if (!host) return; el.innerHTML = html(host); wire(el); }
  function redraw(id){ mounts(id).forEach(draw); }
  function mount(el, host){ if (!el || !host || !host.item) return; el.dataset.apmount = host.item.id; el.__host = host; draw(el); }
  function wire(el){
    const host = el.__host, id = host.item.id, s = st(id);
    el.querySelectorAll('[data-ap]').forEach(c => {
      const k = c.dataset.ap;
      c.addEventListener(c.tagName === 'SELECT' ? 'change' : 'click', e => {
        e.stopPropagation();
        if (s.busy && k !== 'done') return;
        if (k === 'act'){ Object.assign(s, { act: c.value, roll: 0, phase: 'pick', custom: false, restore: false, rep: null, note: '' }); redraw(id); }
        else if (k === 'roll'){ Object.assign(s, { roll: +c.value || 0, phase: 'pick', rep: null, note: '' }); redraw(id); }
        else if (k === 'review') review(host);
        else if (k === 'go') go(host);
        else if (k === 'cancel'){ Object.assign(s, { phase: 'pick', confirmed: null, custom: false, restore: false, note: '' }); redraw(id); }
        else if (k === 'retry'){ Object.assign(s, { want: s.lastWant, custom: true, restore: false, rep: null }); review(host); }
        else if (k === 'restore'){ if (!s.rep) return; Object.assign(s, { want: A().restoreWant(s.rep), restore: true, custom: true, rep: null }); review(host); }
        else if (k === 'done'){ Object.assign(s, { phase: 'pick', rep: null, custom: false, restore: false, note: '', canRetry: false, canRestore: false }); redraw(id); }
      });
    });
  }

  /* ===================== Bungie, for the account that confirmed ===================== */
  function confNow(){
    return { mt: state.acct.membershipType, mid: String(state.acct.membershipId), owner: (typeof ls === 'object' ? ls.get('acctOwner') : localStorage.getItem('acctOwner')) || '', ticket: typeof acctTicket === 'function' ? acctTicket() : null };
  }
  function io(host, conf){
    const it = host.item, s = st(it.id);
    return {
      read: async () => A().liveFrom(await bungie('/Destiny2/' + conf.mt + '/Profile/' + conf.mid + '/Item/' + it.id + '/?components=300,304,305,307,310', null, false, { timeout: TIMEOUT.read }), it.id),
      insert: (step, plan) => !on() ? Promise.reject(new Error('Apply god perks was turned off. Nothing more was sent.'))
        : bungieAction('/Destiny2/Actions/Items/InsertSocketPlugFree/', { plug: { socketIndex: step.socketIndex, socketArrayType: 0, plugItemHash: step.to.h }, itemId: it.id, characterId: plan.charId, membershipType: conf.mt }, { timeout: TIMEOUT.write, once: true }),   // single dispatch (05H hotfix): never resent; an unclear answer is read back
      // a browser that cannot send safely stops before a change is tried, so it never reads as unconfirmed
      context: live => typeof writeLocks === 'function' && !writeLocks() ? { ok: false, code: 'blocked', why: OLD_BROWSER } : A().checkContext(live, { id: it.id, hash: it.hash, signedIn: auth.valid(), enabled: on(),
        accountOk: (!conf.ticket || ticketLive(conf.ticket)) && !!state.acct && String(state.acct.membershipId) === conf.mid && ((typeof ls === 'object' ? ls.get('acctOwner') : '') || '') === conf.owner && host.own(),
        tokenLeft: ((auth.get() || {}).exp || 0) - Date.now() }),
      sleep: ms => new Promise(r => setTimeout(r, ms)),
      stage: (name, x) => { if (host.onStage) host.onStage(name, x); if (name === 'done') return; s.stage = Object.assign({ name }, x); redraw(it.id); }
    };
  }
  // plug definitions Bungie's answer uses that are not loaded yet (cached in IndexedDB after the first time)
  async function needDefs(host, live){
    const miss = new Set(); live.sockets.forEach(x => { if (x.h && !host.defs[x.h]) miss.add(x.h); });
    for (const k in live.reusable) for (const p of live.reusable[k]) if (!host.defs[p.h]) miss.add(p.h);
    if (miss.size) Object.assign(host.defs, await entMany('DestinyInventoryItemDefinition', [...miss]));
  }
  // Review: read this copy now and show exactly what would change. Reads only.
  async function review(host){
    const it = host.item, s = st(it.id); if (s.busy || !on()) return;
    const want = wantNow(s); if (!want || !want.length) return;
    if (!host.own()){ Object.assign(s, { note: 'Sign in and read your own inventory first.', noteErr: true }); redraw(it.id); return; }
    const conf = confNow();
    Object.assign(s, { busy: true, note: '', noteErr: false, stage: { name: 'validating' }, phase: s.phase === 'report' ? 'pick' : s.phase }); redraw(it.id);
    try {
      const x = io(host, conf), live = await x.read();
      const cx = x.context(live);
      if (!cx.ok){ Object.assign(s, { phase: 'pick', note: cx.why, noteErr: true }); return; }
      await needDefs(host, live);
      const opts = optsOf(host), plan = A().build(live, want, opts);
      Object.assign(s, { plan, lastWant: want, confirmed: plan.apply ? { plan, want, opts, conf } : null, phase: plan.apply ? 'review' : 'checked', canRetry: false, canRestore: false,
        note: plan.optimal ? 'Bungie shows this roll already selected. Nothing was sent.' : plan.apply ? '' : 'Nothing the app can change. Nothing was sent.', noteErr: false });
    } catch (e){ const c = A().classify(e); Object.assign(s, { phase: 'pick', note: c.why + ' Nothing was changed.', noteErr: true }); }
    finally { s.busy = false; s.stage = null; redraw(it.id); }
  }
  // Apply: the confirmed plan, re-checked against a fresh read, one change at a time, each confirmed by Bungie
  async function go(host){
    const it = host.item, s = st(it.id); if (s.busy || !s.confirmed || s.phase !== 'review' || A().busy(it.id) || !on()) return;
    const conf = s.confirmed;
    Object.assign(s, { busy: true, phase: 'running', note: 'Keep the game in orbit, a social space, or offline.', noteErr: false, stage: { name: 'validating' } }); redraw(it.id);
    let rep; const thr0 = thrNow(), seq = bump(it.id), x = io(host, conf.conf);
    try { rep = await A().execute(conf, x); }
    catch (e){ rep = { code: 'error', why: A().classify(e).why, applied: [], unchanged: [], failed: [], unverified: [], notTried: [], manual: [] }; }
    s.busy = false; s.stage = null;
    if (rep.code !== 'busy' && rep.code !== 'stale') Promise.resolve().then(() => track(host, rep, { thr0, seq, via: 'panel', read: x.read })).catch(() => {});
    if (rep.code === 'busy'){ s.phase = 'review'; redraw(it.id); return; }
    if (rep.code === 'stale'){
      Object.assign(s, { plan: rep.plan, confirmed: rep.plan.apply ? Object.assign({}, conf, { plan: rep.plan }) : null, phase: rep.plan.apply ? 'review' : 'checked', note: rep.why, noteErr: true });
      redraw(it.id); return;
    }
    await settle(host, rep);
    Object.assign(s, { rep, phase: 'report', note: '', canRetry: !!(rep.failed.length || rep.unverified.length || rep.notTried.length), canRestore: rep.applied.length > 0 && !s.restore, targets: null, tkey: '' });
    if (rep.applied.length && typeof toast === 'function') toast('Applied ' + rep.applied.length + ' perk change' + (rep.applied.length === 1 ? '' : 's') + ' to ' + it.name + ' (confirmed by Bungie)');
    redraw(it.id);
    if (host.after) try { host.after(rep); } catch (e){ console.warn(e); }
  }
  // after any run: the copy as Bungie shows it now, then its evaluation refreshed where it is (or marked out of date)
  async function settle(host, rep){
    const it = host.item;
    if (rep.live){
      it.cur = {}; rep.live.sockets.forEach((x, k) => { if (x.h) it.cur[k] = x.h; });
      it.rp = {}; for (const k in rep.live.reusable) it.rp[k] = rep.live.reusable[k].map(p => ({ plugItemHash: p.h, canInsert: p.canInsert, enabled: p.enabled }));
      if (rep.live.charId) it.charId = rep.live.charId;
      try { await needDefs(host, rep.live); } catch (e){ /* names fall back to the lite manifest */ }
      names(host);
    }
    if (!rep.applied.length && !rep.unverified.length) return;   // nothing was sent or nothing changed: no redraw, no read
    if (window.rollForget) await rollForget(it.id, rep.live || null);
    let ok = false;
    // a change that could not be confirmed leaves the copy's saved verdict out of date (never a cleanup candidate)
    if (!rep.unverified.length && host.reEvaluate){ try { ok = await host.reEvaluate(rep); } catch (e){ console.warn('re-evaluate', e); } }
    if (!ok && window.WeaponEval) WeaponEval.markStale(it.id, 'perks');
    try { window.dispatchEvent(new CustomEvent('d2rc:verdicts', { detail: { id: it.id } })); } catch (e){ /* old browsers */ }
  }
  /* ===================== operations monitoring (PR 4) ===================== */
  // Known issue KI-03A-1 (docs/apply-god-perks.md): on Yeartide Apex a change that ran into Bungie's rate limit was read
  // back as applied while the perk icons shown looked different. Every perk run is counted (core.js opsPerk, no ids), and
  // after a run that saw a throttled answer the copy is read once more, 2.5 s later (read only, bounded): when Bungie then
  // shows something else, the card is redrawn from that read and the run is recorded as "differs".
  const WATCH = [{ id: 'KI-03A-1', re: /^Yeartide Apex\b/i }];
  const CONFIRM_MS = 2500;
  const seqs = new Map();
  const bump = id => { const n = (seqs.get(String(id)) || 0) + 1; seqs.set(String(id), n); return n; };
  const thrNow = () => (typeof opsThrottles === 'function' ? opsThrottles() : 0);
  // the report agrees with the state it was drawn from: every applied perk is on the copy Bungie returned
  const consistent = rep => !rep.live || (rep.applied || []).every(s => ((rep.live.sockets[s.socketIndex] || {}).h) === s.to.h);
  function track(host, rep, m){
    const it = host.item, thr = Math.max(0, thrNow() - (m.thr0 || 0));
    const watch = (WATCH.find(w => w.re.test(it.name || '')) || {}).id || '';
    const meta = { hash: it.hash, name: it.name, via: m.via, throttled: thr, watch, mismatch: !consistent(rep) };
    const note = c => { if (typeof opsPerk === 'function') opsPerk(rep, Object.assign(meta, { confirm: c })); };
    if (!thr || !rep.applied.length || !rep.live || !m.read){ note(''); return Promise.resolve(''); }
    return confirmAfterThrottle(host, rep, m).then(c => { note(c); return c; });
  }
  async function confirmAfterThrottle(host, rep, m){
    const it = host.item, s = st(it.id);
    // one read only, after at least 2.5 s and at least what Bungie asked for (ThrottleSeconds / Retry-After), at most 10 s;
    // never a write: a change that did not show up is reported, never sent again
    const asked = (typeof opsThrottleWait === 'function' ? opsThrottleWait() : 0) * 1000;
    await new Promise(r => setTimeout(r, m.wait != null ? m.wait : Math.min(10000, Math.max(CONFIRM_MS, asked))));
    // another change on this copy started meanwhile: its own read back is the truth, nothing to compare
    if (seqs.get(String(it.id)) !== m.seq || A().busy(it.id)) return 'skipped';
    let fresh;
    try { fresh = await m.read(); } catch (e){ return 'failed'; }
    const diff = rep.applied.filter(x => ((fresh.sockets[x.socketIndex] || {}).h) !== ((rep.live.sockets[x.socketIndex] || {}).h));
    if (!diff.length) return 'same';
    // Bungie now shows something else: draw what it shows, mark the verdict out of date, say so in the panel
    if (seqs.get(String(it.id)) !== m.seq) return 'skipped';
    const r2 = Object.assign({}, rep, { live: fresh, applied: [], unverified: diff });
    try { await settle(host, r2); } catch (e){ /* display only */ }
    if (window.WeaponEval) WeaponEval.markStale(it.id, 'perks');
    if (s.rep === rep){ s.note = 'Checked again after a Bungie rate limit: the copy now shows different perks than first reported. The view shows what Bungie shows now; check in game.'; s.noteErr = true; }
    redraw(it.id);
    return 'differs';
  }

  // have / sel from the plugs (full definitions first, then the lite manifest)
  function names(host){
    const it = host.item, L = (typeof state === 'object' && state && state.defs) || {};
    const nm = h => (((host.defs[h] || {}).displayProperties || {}).name) || (L[h] || {}).n || '';
    it.sel = new Set(Object.values(it.cur || {}).map(h => nrm(nm(h))).filter(Boolean));
    it.have = new Set(it.sel); it.plugAt = {};
    for (const k in (it.rp || {})) for (const p of it.rp[k]){ const n = nrm(nm(p.plugItemHash)); if (!n) continue; it.have.add(n); if (p.canInsert !== false) it.plugAt[n] = { socketIndex: +k, plugItemHash: p.plugItemHash }; }
  }

  /* ===================== a host for any owned copy (roll card on every page) ===================== */
  // src: the roll card's data for this copy (sockets 305, reusable plugs 310, stats 304, character)
  async function hostFor(id, hash, src){
    const L = (typeof state === 'object' && state && state.defs) || {}, g = (state.gear && state.gear.get(String(id))) || {};
    const it = { id: String(id), hash: +hash, name: (L[hash] || {}).n || g.name || '', type: (L[hash] || {}).t || g.type || '', tier: (L[hash] || {}).tier || g.tier || 0,
      charId: src.charId || g.charId || null, postmaster: !!g.postmaster, equipped: !!g.equipped, locked: !!g.locked, cur: {}, rp: src.reuse || {}, gearTier: (src.ins || {}).gearTier || 0 };
    (src.sockets || []).forEach((x, k) => { if (x.plugHash) it.cur[k] = x.plugHash; });
    const hashes = new Set(Object.values(it.cur)); for (const k in it.rp) for (const p of it.rp[k]) hashes.add(p.plugItemHash);
    const [defs, def, c] = await Promise.all([entMany('DestinyInventoryItemDefinition', [...hashes]), ent('DestinyInventoryItemDefinition', hash).catch(() => null), ctxFor(hash)]);
    const host = { item: it, defs, ids: false, ctx: c.ctx || null, ctxWhy: c.why || '', where: g.loc || (it.charId ? 'on a character' : 'Vault') };
    names(host);
    host.columns = def ? A().columns(def, defs, A().fromScan(it)) : [];
    if (!host.columns.length && !host.ctxWhy) host.ctxWhy = 'Unsupported sockets: no perk columns found for this weapon.';
    host.own = () => !!(typeof auth === 'object' && auth.valid() && state.acct && state.gear && state.gear.get(String(id)) && (typeof historyVisible !== 'function' || historyVisible()));
    host.evalItem = () => evalItem(host);
    const saved = window.WeaponEval && WeaponEval.saved(id);
    host.first = saved && saved.bf ? (Object.entries(RollEngine.PROFILES).find(([, p]) => p.label === saved.bf) || [])[0] : null;
    host.possible = saved && saved.ms && saved.ms.length ? 'Best possible roll needs ' + saved.ms.join(', ') + ', not on this copy.' : '';
    host.move = typeof window.rollMoveBar === 'function' ? rollMoveBar(id) : '';
    host.reEvaluate = () => reEvaluate(host);
    return host;
  }
  // the item the roll engine and the evaluation rate: this copy's perks plus what the last My Weapons scan knew
  function evalItem(host){
    const it = host.item, raw = savedRaw(it.id), pc = (raw && raw[5]) || {};
    let tags = ''; try { const t = JSON.parse(localStorage.getItem('tags') || '{}')[it.id]; tags = Array.isArray(t) ? t.join(' ') : (t || ''); } catch (e){ /* no tags */ }
    return { id: it.id, hash: it.hash, name: it.name, have: it.have, sel: it.sel, type: it.type, tier: it.tier, gearTier: it.gearTier, locked: it.locked, crafted: !!pc.cr,
      equipped: it.equipped, stats: null, plugAt: it.plugAt, loadout: pc.lo === 'yes' ? true : pc.lo === 'no' ? false : null, element: pc.el || '', enh: !!pc.en,
      adept: !!pc.ad || /\((adept|timelost|harrowed)\)/i.test(it.name || ''), mine: false, tags, copies: pc.dc || 1 };
  }
  function savedRaw(id){ try { const v = JSON.parse(localStorage.getItem('verdicts:weapons') || 'null'); return v && v.m && v.m[id] || null; } catch (e){ return null; } }
  // re-rate this copy with the same evaluation My Weapons uses and save it for every page; duplicate ranks of the same
  // weapon are re-ordered from the saved scores (roles are recomputed by the next My Weapons scan)
  async function reEvaluate(host){
    const it = host.item, c = host.ctx; if (!c || !window.WeaponEval || !window.RollEngine) return false;
    const raw = savedRaw(it.id) || [];
    const ev = WeaponEval.evaluate(evalItem(host), c);
    let split = null; try { split = RollEngine.split(it.hash, it.have, c.nameOf, c.typeOf, c.wl, { type: it.type, sel: it.sel }); if (window.WeaponView) split = WeaponView.alignSplit(split, ev); } catch (e){ /* graph only */ }
    // the duplicate role (best for an activity / potentially redundant) from the last scan no longer applies once the
    // perks changed: it is dropped, never carried over, until My Weapons compares every copy again. Cleanup candidacy
    // comes from this copy's own fresh evaluation (weaponeval.js), never from a duplicate role.
    const entry = WeaponEval.entry(ev, { split, old: raw[3], rank: raw[2], role: null });
    const v = JSON.parse(localStorage.getItem('verdicts:weapons') || '{"m":{}}'); v.m = v.m || {}; v.m[it.id] = entry;
    // duplicate order among the copies of this weapon this page knows (by best score)
    const same = state.gear ? [...state.gear.values()].filter(g => g.hash === it.hash && v.m[g.id]) : [];
    if (same.length > 1){
      const sc = id => { const x = (v.m[id] || [])[5] || {}; return Math.max(x.pe ? x.pe[0] : -1, x.pp ? x.pp[0] : -1); };
      same.sort((a, b) => sc(b.id) - sc(a.id)).forEach((g, k) => { v.m[g.id][2] = (k + 1) + '/' + same.length; });
    }
    try { localStorage.setItem('verdicts:weapons', JSON.stringify(v)); } catch (e){ return false; }
    WeaponEval.forgetSaved();
    return true;
  }

  /* ===================== roll card: the action line, then the panel on demand ===================== */
  // a short line under the roll card's evaluation: the prominent action when there is something to apply, else why not
  function cardLine(id, hash){
    const sv = window.WeaponEval && WeaponEval.saved(id), g = (typeof state === 'object' && state && state.gear && state.gear.get(String(id))) || null;
    if (!g || g.kind !== 'weapons') return '';
    const btn = (label, cls) => '<button class="ghost apopen ' + (cls || '') + '" data-apopen="' + esc(id + '|' + hash) + '">' + label + '</button>';
    let line = '';
    if (blocked()) line = '<span class="dim-lbl">' + esc(blocked()) + '</span>';
    else if (!on()) line = '<span class="dim-lbl">In-game changes are off for this account.</span>';
    else if (sv && sv.ex) line = '<span class="dim-lbl">Exotic: perks are fixed, nothing to apply.</span>';
    else if (sv && sv.ch && sv.ch.length) line = btn('Review recommended perks (' + sv.ch.length + ')', 'apply') + (sv.adv === 0 ? '<span class="dim-lbl">Optional: your selected perks score as well on mechanics and stats.</span>' : '');
    // 05H hotfix: "already selected" only when the recommended roll is complete on this copy; traits this copy cannot
    // select are named instead (switching never offers a perk the copy does not have)
    else if (sv && sv.v && (sv.ms || []).length) line = '<span class="dim-lbl">Best selectable perks already chosen. Not on this copy: ' + esc(sv.ms.join(', ')) + '.</span> ' + btn('Activities and alternatives');
    else if (sv && sv.v) line = '<span class="dim-lbl">Recommended perks already selected.</span> ' + btn('Activities and alternatives');
    else line = '<span class="dim-lbl">Stale or incomplete data: not rated yet.</span> ' + btn('Check recommended perks');
    // the full detail view (perk grid, stats, rolls, the same panel) is one click away from every roll card
    const full = '<a class="rp-full" data-apfull="' + esc(id) + '" href="index.html?v=__BUILD__#open=' + encodeURIComponent(id) + '">Full weapon details</a>';
    return '<div class="rp-apply" data-apcard="' + esc(id) + '"><div class="rp-apline">' + line + full + '</div><div class="rp-apmount"></div></div>';
  }
  // open the shared panel inside a roll card
  async function openIn(card, id, hash){
    const m = card.querySelector('.rp-apmount'); if (!m) return;
    const b = card.querySelector('[data-apopen]'); if (b){ b.disabled = true; b.textContent = 'Loading recommendations…'; }
    try {
      const src = typeof window.rollSrc === 'function' ? await rollSrc(id, hash) : null;
      if (!src) throw new Error('Could not read this copy.');
      const host = await hostFor(id, hash, src);
      if (b) b.remove();
      mount(m, host);
      if (window.rollPlace) rollPlace();
    } catch (e){ if (b){ b.disabled = false; b.textContent = 'Retry'; } m.innerHTML = '<div class="apnote err">' + esc(e.message) + '</div>'; }
  }
  document.addEventListener('click', e => {
    // on My Weapons the full detail view opens in place; other pages follow the link to it
    const f = e.target.closest('[data-apfull]');
    if (f && typeof openDetail === 'function' && typeof state === 'object' && state && Array.isArray(state.items)){
      const it = state.items.find(x => String(x.id) === f.dataset.apfull);
      if (it){ e.preventDefault(); e.stopPropagation(); openDetail(it, it.hash); }
      return;
    }
    const b = e.target.closest('[data-apopen]'); if (!b) return;
    e.stopPropagation(); e.preventDefault();
    const [id, hash] = b.dataset.apopen.split('|'), card = b.closest('[data-apcard]');
    if (card) openIn(card, id, +hash);
  }, true);

  /* ===================== one perk click on a roll card ===================== */
  /* The older single perk buttons, now with the same checks: setting on, own copy, account, eligibility (free,
     selectable, reversible), on a character. The state the player saw is the starting point (no extra read), one socket,
     one plug, confirmed by Bungie. Shows Validating, Applying, Verifying with Bungie, then Applied / Failed / Unconfirmed. */
  async function single(o){
    // o: { id, hash, socketIndex, plugHash, src, onStage(name, text), onDone(rep) }
    const fail = why => ({ code: 'refused', why, applied: [], unverified: [], failed: [], notTried: [], manual: [], unchanged: [] });
    if (!on()) return fail('Perk changes are off for this account.');
    if (!(typeof auth === 'object' && auth.valid() && state.acct)) return fail('Sign in with Bungie first.');
    if (A().busy(o.id)) return Object.assign(fail('A perk change for this weapon is already running.'), { code: 'busy' });
    o.onStage && o.onStage('validating');
    const host = await hostFor(o.id, o.hash, o.src);
    const conf = confNow();
    const pre = A().fromScan(host.item);
    const want = [{ socketIndex: +o.socketIndex, plugHash: +o.plugHash, key: nrm((((host.defs[o.plugHash] || {}).displayProperties) || {}).name || (state.defs[o.plugHash] || {}).n || ''), role: 'pick',
      name: ((((host.defs[o.plugHash] || {}).displayProperties) || {}).name || '').replace(/^Enhanced\s+/i, '') }];
    const x = io(host, conf); x.stage = (name, i) => { if (o.onStage && name !== 'done') o.onStage(name, i); };
    let rep; const thr0 = thrNow(), seq = bump(o.id);
    try { rep = await A().execute({ single: true, pre, want, opts: optsOf(host) }, x); }
    catch (e){ rep = Object.assign(fail(A().classify(e).why), { code: 'error', calls: null }); }   // a write may have left: never "not sent"
    await settle(host, rep);
    // monitoring and the confirming read after a throttled change run after the card has its answer (not awaited)
    Object.defineProperty(rep, 'confirmed', { value: track(host, rep, { thr0, seq, via: 'single', read: x.read, wait: o.confirmWait }), enumerable: false });
    return rep;
  }

  /* 05L: the perks you selected on a card. Reads the copy, shows exactly what would change (o.confirm), then runs the
     same confirmed plan as Apply god perks: fresh read, same signature or nothing is sent, one change at a time, read back. */
  async function picks(o){
    // o: { id, hash, picks: [{socketIndex, plugHash}], src, confirm(plan, item) -> Promise<bool>, onStage(name, info) }
    const fail = (why, code) => ({ code: code || 'refused', why, calls: 0, applied: [], unverified: [], failed: [], notTried: [], manual: [], unchanged: [] });
    if (!on()) return fail('Perk changes are off for this account.', 'off');
    if (!(typeof auth === 'object' && auth.valid() && state.acct)) return fail('Sign in with Bungie first.', 'signin');
    if (A().busy(o.id)) return fail('A perk change for this weapon is already running.', 'busy');
    o.onStage && o.onStage('validating');
    const host = await hostFor(o.id, o.hash, o.src);
    if (!host.own()) return fail('Sign in and read your own inventory first.', 'account');
    const conf = confNow(), x = io(host, conf);
    x.stage = (name, i) => { if (o.onStage && name !== 'done') o.onStage(name, i); };
    let plan, want, opts;
    try {
      const live = await x.read(), cx = x.context(live);
      if (!cx.ok) return fail(cx.why, cx.code);
      await needDefs(host, live);
      want = o.picks.map(k => { const name = ((((host.defs[k.plugHash] || {}).displayProperties) || {}).name || (state.defs[k.plugHash] || {}).n || '');
        return { socketIndex: +k.socketIndex, plugHash: +k.plugHash, key: nrm(name), role: 'pick', name: name.replace(/^Enhanced\s+/i, '') }; });
      opts = optsOf(host); plan = A().build(live, want, opts);
      if (!plan.apply) return Object.assign(fail(plan.optimal ? 'Already selected. Nothing was sent.' : ((plan.steps.find(s => s.why && s.status !== 'unchanged') || {}).why || 'Not a change the app can make') + '. Nothing was sent.', plan.optimal ? 'optimal' : 'manual'), { manual: plan.steps.filter(s => s.status !== 'unchanged') });
    } catch (e){ const c = A().classify(e); return fail(c.why + ' Nothing was changed.', c.code); }
    const ch = (state.chars || []).find(c => c.id === plan.charId);
    if (o.confirm && !await o.confirm(plan, { name: host.item.name, charName: ch ? ch.name : '' })) return fail('Cancelled. Nothing was sent.', 'cancel');
    let rep; const thr0 = thrNow(), seq = bump(o.id);
    try { rep = await A().execute({ plan, want, opts }, x); }
    catch (e){ rep = Object.assign(fail(A().classify(e).why, 'error'), { calls: null }); }   // a write may have left: never "not sent"
    await settle(host, rep);
    Object.defineProperty(rep, 'confirmed', { value: track(host, rep, { thr0, seq, via: 'single', read: x.read, wait: o.confirmWait }), enumerable: false });
    return rep;
  }

  window.PerkPanel = { on, mount, redraw, reset, ctxFor, forgetLists, hostFor, cardLine, single, picks, reEvaluate, explain, state: st, TIMEOUT, WATCH, track, consistent };
})();
