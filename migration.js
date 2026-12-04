/* Import and migration center engine (window.Migration, 05I). Reads files you chose: a DIM data backup
   (dim-data.json: loadouts, tags and notes, item hash tags, settings, searches, tracked triumphs), DIM spreadsheets
   (weapons, armor, Ghosts), D2 Command Center build files and its own private account backup. It works out what each record
   would change, writes only what you chose after a fresh read says the same thing, and can undo it. No DOM and no
   requests: migrate.html reads Bungie and the files, migration.worker.js parses them off the page.

   Imported data is data, never a command. Nothing here changes anything in game. Ids from a file count only when that
   exact copy is in the signed-in account's own read. Another account's tags and notes are never imported. Files never
   leave the browser. Shapes read from dim-api 8510ede5d9dc and DIM b14bb3ef6a06 (docs/dim-migration.md). */
(function(root){
  'use strict';
  const VERSION = '1.0.0';
  const LIMITS = { files: 12, file: 25e6, total: 60e6, rows: 20000, columns: 200, field: 8000, nodes: 3000000,
    annotations: 50000, searches: 5000, hashTags: 20000, triumphs: 5000, listed: 200, note: 2000, history: 10 };
  const FORMAT = 'd2rc.account';
  const TAGS = ['favorite', 'keep', 'infuse', 'archive', 'junk'], PROTECT = ['favorite', 'keep'];
  const SECTIONS = ['builds', 'annotations', 'settings', 'searches', 'history', 'archive'];
  const STATUSES = ['new', 'unchanged', 'conflict', 'unresolved', 'unsupported', 'skipped'];
  const CSV_KIND = { weapon: 'Weapons', armor: 'Armor', ghost: 'Ghosts' };
  const ITEM_TYPE = { weapon: 3, armor: 2, ghost: 24 };
  const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const PRIVATE_SETTING = /token|auth|secret|password|cookie|session|api|url|key|permission|webhook|email|membership|account/i;

  // "1 tag was", "3 tags were"
  const some = (n, one, many) => n.toLocaleString() + ' ' + (n === 1 ? one : many);
  const isObj = v => !!v && typeof v === 'object' && !Array.isArray(v);
  const str = v => v == null ? '' : String(v);
  const clean = s => str(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u2028\u2029]/g, ' ').trim();
  const idOk = v => typeof v === 'string' && /^\d{1,20}$/.test(v) && !/^0+$/.test(v);
  const hashOk = v => { const n = typeof v === 'string' && /^\d{1,10}$/.test(v) ? +v : v; return Number.isInteger(n) && n > 0 && n <= 4294967295 ? n : null; };
  const stable = v => v === undefined ? 'undefined' : JSON.stringify(v, (k, x) => isObj(x) ? Object.fromEntries(Object.keys(x).sort().map(y => [y, x[y]])) : x);
  const same = (a, b) => stable(a) === stable(b);
  const copy = v => v === undefined ? undefined : JSON.parse(JSON.stringify(v));
  function fnv(s){ let h = 0x811c9dc5; for (let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; } return h.toString(36) + '-' + s.length.toString(36); }

  /* ===================== CSV (RFC 4180, bounded) ===================== */
  function parseCsv(text, o){
    o = o || {};
    const maxRows = o.maxRows || LIMITS.rows, maxCols = o.maxColumns || LIMITS.columns, maxField = o.maxField || LIMITS.field;
    const t = str(text).replace(/^\ufeff/, '');
    const rows = [], bad = [];
    let row = [], field = '', i = 0, quoted = false, wasQuoted = false, line = 1, rowLine = 1, flag = '';
    const n = t.length;
    const endField = () => { if (row.length < maxCols) row.push(field); else flag = flag || 'more than ' + maxCols + ' columns'; field = ''; wasQuoted = false; };
    const endRow = () => {
      endField();
      if (!(row.length === 1 && row[0] === '')){
        if (rows.length > maxRows) throw new Error('More than ' + maxRows.toLocaleString() + ' rows. Nothing was read from this file.');
        if (flag) bad.push({ line: rowLine, why: flag });
        rows.push(row);
        if (o.progress && rows.length % 2000 === 0) o.progress(i / n);
      }
      row = []; flag = ''; rowLine = line;
    };
    const add = s => { if (field.length + s.length <= maxField) field += s; else { field += s.slice(0, maxField - field.length); flag = flag || 'a value over ' + maxField + ' characters was cut'; } };
    while (i < n){
      const c = t[i];
      if (quoted){
        if (c === '"'){
          if (t[i + 1] === '"'){ add('"'); i += 2; continue; }
          quoted = false; i++; continue;
        }
        let j = t.indexOf('"', i); if (j < 0) j = n;
        const part = t.slice(i, j); for (let k = part.indexOf('\n'); k >= 0; k = part.indexOf('\n', k + 1)) line++;
        add(part); i = j; continue;
      }
      if (c === '"' && field === '' && !wasQuoted){ quoted = true; wasQuoted = true; i++; continue; }
      if (c === ','){ endField(); i++; continue; }
      if (c === '\r' || c === '\n'){ if (c === '\r' && t[i + 1] === '\n') i++; i++; line++; endRow(); continue; }
      if (wasQuoted) flag = flag || 'text after a closing quote';
      let j = i + 1; while (j < n && t[j] !== ',' && t[j] !== '\n' && t[j] !== '\r') j++;
      add(t.slice(i, j)); i = j;
    }
    if (quoted) flag = 'a quoted value never ends';
    if (field !== '' || row.length || wasQuoted) endRow();
    const headers = (rows.shift() || []).map(h => clean(h));
    return { headers, rows, bad };
  }
  function csvKind(headers){
    const h = new Set(headers.map(x => x.toLowerCase()));
    if (!['name', 'hash', 'id'].every(x => h.has(x))) return null;
    if (h.has('equippable')) return 'armor';
    if (h.has('category') || h.has('ammo')) return 'weapon';
    if (h.has('owner') && !h.has('type')) return 'ghost';
    return null;
  }
  function readCsv(text, o){
    const first = str(text).slice(0, 4000);
    if (!/(^|,)"?Id"?(,|\r|\n)/i.test(first)) throw new Error('Not a DIM spreadsheet: the first line has no Id column.');
    const c = parseCsv(text, o), kind = csvKind(c.headers);
    if (!kind) throw new Error('Not a DIM weapon, armor or Ghost spreadsheet (the column names do not match).');
    const at = {}; c.headers.forEach((h, i) => { const k = h.toLowerCase(); if (!(k in at)) at[k] = i; });
    const perkAt = c.headers.findIndex(h => /^perks( \d+)?$/i.test(h));
    const get = (r, k) => at[k] == null ? '' : str(r[at[k]]);
    const rows = [], bad = c.bad.slice(0, LIMITS.listed);
    let badRows = c.bad.length, sheetIds = 0;
    for (const r of c.rows){
      const rawId = clean(get(r, 'id')).replace(/^["']+|["']+$/g, ''), hash = hashOk(clean(get(r, 'hash')));
      if (/^\d(\.\d+)?e\+?\d+$/i.test(rawId)) sheetIds++;
      if (!hash){ badRows++; if (bad.length < LIMITS.listed) bad.push({ line: 0, why: 'a row without a usable item hash' }); continue; }
      const perks = perkAt < 0 ? [] : r.slice(perkAt).map(clean).filter(Boolean);
      const tag = clean(get(r, 'tag')).toLowerCase();
      const num = k => { const v = clean(get(r, k)); return /^\d{1,6}$/.test(v) ? +v : null; };
      const yes = k => { const v = clean(get(r, k)).toLowerCase(); return v === 'true' ? true : v === 'false' ? false : null; };
      rows.push({ id: idOk(rawId) ? rawId : null, hash, name: clean(get(r, 'name')).slice(0, 120), tag, notes: str(get(r, 'notes')).slice(0, LIMITS.note * 2),
        owner: clean(get(r, 'owner')).slice(0, 60), equipped: yes('equipped'), locked: yes('locked'), power: num('power'), tier: num('tier'),
        selected: perks.filter(p => p.endsWith('*')).map(p => p.slice(0, -1).trim()), listed: perks.filter(p => !p.endsWith('*')).slice(0, 60) });
    }
    if (sheetIds) bad.unshift({ line: 0, why: sheetIds + ' ids were rounded by a spreadsheet program and cannot be matched. Export the file again from DIM.' });
    return { kind: 'csv', category: kind, rows, bad, badRows };
  }

  /* ===================== DIM data backup ===================== */
  function readDim(obj){
    const out = { kind: 'dim', loadouts: [], tags: [], hashTags: [], settings: null, searches: [], triumphs: [], unknown: [], bad: {}, d1: 0 };
    const bad = k => { out.bad[k] = (out.bad[k] || 0) + 1; };
    const list = (k, max) => { const v = obj[k]; if (v == null) return []; if (!Array.isArray(v)){ bad(k); return []; } if (v.length > max) throw new Error('More than ' + max.toLocaleString() + ' ' + k + ' in one file. Nothing was read.'); return v; };
    const pid = x => idOk(str(x)) ? str(x) : '';
    const d2 = x => { if (x.destinyVersion != null && x.destinyVersion !== 2){ out.d1++; return false; } return true; };
    for (const k of Object.keys(obj)) if (!['settings', 'loadouts', 'tags', 'itemHashTags', 'triumphs', 'searches'].includes(k)) out.unknown.push(clean(k).slice(0, 40));
    for (const x of list('loadouts', 5000)){ if (!isObj(x) || !isObj(x.loadout)){ bad('loadouts'); continue; } if (d2(x)) out.loadouts.push({ platformMembershipId: pid(x.platformMembershipId), destinyVersion: 2, loadout: x.loadout }); }
    for (const x of list('tags', LIMITS.annotations)){
      const a = isObj(x) ? (isObj(x.annotation) ? x.annotation : x) : null;
      if (!a || typeof a.id !== 'string'){ bad('tags'); continue; }
      if (!d2(x)) continue;
      out.tags.push({ pid: pid(x.platformMembershipId), id: clean(a.id).slice(0, 40), tag: clean(a.tag).toLowerCase().slice(0, 40), note: str(a.notes).slice(0, LIMITS.note * 2), crafted: Number.isSafeInteger(a.craftedDate) && a.craftedDate > 0 ? a.craftedDate : null });
    }
    for (const x of list('itemHashTags', LIMITS.hashTags)){
      const a = isObj(x) ? (isObj(x.itemHashTag) ? x.itemHashTag : x) : null, h = a && hashOk(a.hash);
      if (!h){ bad('itemHashTags'); continue; }
      out.hashTags.push({ pid: pid(x.platformMembershipId), hash: h, tag: clean(a.tag).toLowerCase().slice(0, 40), note: str(a.notes).slice(0, LIMITS.note) });
    }
    for (const x of list('triumphs', 200)){
      if (!isObj(x) || !Array.isArray(x.triumphs)){ bad('triumphs'); continue; }
      out.triumphs.push({ pid: pid(x.platformMembershipId), hashes: [...new Set(x.triumphs.map(hashOk).filter(Boolean))].slice(0, LIMITS.triumphs) });
    }
    for (const x of list('searches', LIMITS.searches)){
      const s = isObj(x) ? (isObj(x.search) ? x.search : x) : null, q = s && typeof s.query === 'string' ? clean(s.query) : '';
      if (!q){ bad('searches'); continue; }
      if (!d2(x)) continue;
      out.searches.push({ pid: pid(x.platformMembershipId), q: q.slice(0, 500), cut: q.length > 500, saved: s.saved === true, type: s.type === 2 ? 'loadout' : 'item', lastUsage: Number.isSafeInteger(s.lastUsage) && s.lastUsage > 0 ? s.lastUsage : null });
    }
    if (obj.settings != null){ if (isObj(obj.settings)) out.settings = obj.settings; else bad('settings'); }
    return out;
  }

  /* One file's text to a parsed record. io.safeParse = LoadoutIO.safeParse. */
  function readFile(name, text, io){
    const size = str(text).length;
    const file = { name: clean(name).slice(0, 120) || 'file', size, fingerprint: fnv(str(text)) };
    if (size > LIMITS.file) return { file, kind: 'error', error: 'Too large (over ' + LIMITS.file / 1e6 + ' MB). Nothing was read.' };
    try {
      const head = str(text).replace(/^\ufeff/, '').trimStart()[0];
      if (head !== '{' && head !== '[') return Object.assign({ file }, readCsv(text, io));
      const v = io.safeParse(text, LIMITS.file, { nodes: LIMITS.nodes });
      if (isObj(v) && v.format === FORMAT){
        if (v.v !== 1) throw new Error('Made by a newer version of D2 Command Center. Update the app to read it. Nothing was imported.');
        return { file, kind: 'account', data: v };
      }
      if (isObj(v) && !v.format && !v.schema && !v.loadout && (Array.isArray(v.loadouts) || Array.isArray(v.tags) || Array.isArray(v.searches) || Array.isArray(v.itemHashTags) || isObj(v.settings))) return Object.assign({ file }, readDim(v));
      if (Array.isArray(v) || (isObj(v) && (/^d2rc\./.test(str(v.format)) || v.schema || v.loadout || v.equipped || v.unequipped || v.parameters))) return { file, kind: 'builds', data: v };
      throw new Error('Not a format this center reads: a DIM data backup, a DIM spreadsheet, or a D2 Command Center file.');
    } catch (e){ return { file, kind: 'error', error: clean(e && e.message).slice(0, 200) || 'Could not be read' }; }
  }

  /* ===================== the plan =====================
     env: { owner, account: {membershipType, membershipId} | null, linked: [ids], crossSave, snap, defs, plugNames,
       local: { tags, notes, optSettings (this owner's classes), rollPrefs, archive }, builds, manifest,
       LoadoutIO, Loadouts, BuildOpt }
     choices: { include: {section: bool}, ops: {key: {selected, choice}} } */
  function analyze(files, env, choices){
    choices = choices || { include: {}, ops: {} };
    const signed = !!(env.owner && env.account && env.snap);
    const me = signed ? String(env.account.membershipId) : '';
    const linked = new Set((env.linked || []).map(String));
    const local = Object.assign({ tags: {}, notes: {}, optSettings: {}, rollPrefs: undefined, archive: undefined }, env.local);
    const plan = { signed, sections: Object.fromEntries(SECTIONS.map(s => [s, []])), notes: [], files: [], recon: [], profiles: [], foreign: { tags: 0, searches: 0, other: 0 } };
    const note = m => { if (!plan.notes.includes(m)) plan.notes.push(m); };
    const whose = pid => !pid ? 'unnamed' : pid === me ? 'mine' : linked.has(pid) ? 'linked' : signed ? 'foreign' : 'unknown';
    const usable = pid => { const w = whose(pid); return w === 'mine' || w === 'linked' || w === 'unnamed'; };
    const op = (section, key, status, o) => {
      const want = (choices.ops || {})[key] || {};
      const selectable = status !== 'unchanged' && status !== 'unresolved' && status !== 'unsupported' && !!o.writes;
      const choice = o.options ? (o.options.some(x => x.v === want.choice) ? want.choice : o.options[0].v) : null;
      const def = o.selected != null ? o.selected : status === 'new' || status === 'conflict';
      const x = { key, section, status, title: o.title, detail: o.detail || '', options: o.options || null, choice, selectable,
        selected: selectable && (want.selected != null ? !!want.selected : def), writes: o.writes ? o.writes(choice) : [] };
      plan.sections[section].push(x);
      return x;
    };

    const seen = new Map(), use = [];
    for (const f of files){
      const entry = { name: f.file.name, kind: f.kind === 'csv' ? CSV_KIND[f.category] + ' spreadsheet' : ({ dim: 'DIM data backup', builds: 'Build file', account: 'D2 Command Center private backup', error: 'Not read' })[f.kind], note: f.error || '' };
      if (f.kind !== 'error' && seen.has(f.file.fingerprint)) entry.note = 'Identical to ' + seen.get(f.file.fingerprint) + ': counted once';
      else if (f.kind !== 'error'){ seen.set(f.file.fingerprint, f.file.name); use.push(f); }
      plan.files.push(entry);
    }

    /* who the files are about */
    const prof = new Map();
    const count = (pid, k) => { if (!pid) return; const p = prof.get(pid) || { who: whose(pid), tail: pid.slice(-4), n: {} }; p.n[k] = (p.n[k] || 0) + 1; prof.set(pid, p); };

    /* ---------- tags and notes ---------- */
    const ann = new Map();   // id -> [{from, tag, note, hash}]
    const addAnn = (id, src) => { const a = ann.get(id) || []; if (!a.some(x => x.tag === src.tag && x.note === src.note)) a.push(src); ann.set(id, a); };
    let placeholders = 0, unknownTags = 0, cut = 0;
    const normTag = t => { if (!t) return ''; if (TAGS.includes(t)) return t; unknownTags++; return ''; };
    const normNote = n => { const s = str(n).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ' ').trim(); if (s.length > LIMITS.note) cut++; return s.slice(0, LIMITS.note); };
    const unresolvedTags = {};

    for (const f of use){
      if (f.kind === 'dim'){
        for (const x of f.loadouts) count(x.platformMembershipId, 'loadouts');
        for (const x of f.tags){
          count(x.pid, 'tags');
          if (signed && !usable(x.pid)){ plan.foreign.tags++; continue; }
          if (!idOk(x.id)){ placeholders++; continue; }
          const tag = normTag(x.tag), n = normNote(x.note);
          if (tag || n) addAnn(x.id, { from: f.file.name, tag, note: n, hash: null, pid: x.pid });
        }
        if (f.d1) note(some(f.d1, 'Destiny 1 record', 'Destiny 1 records') + ' skipped.');
        const badKeys = Object.keys(f.bad);
        if (badKeys.length) note('Malformed records left out: ' + badKeys.map(k => f.bad[k] + ' in ' + k).join(', ') + '.');
        if (f.unknown.length) note('Parts of the backup this app does not know, not imported: ' + f.unknown.slice(0, 8).join(', ') + '.');
      }
      if (f.kind === 'csv'){
        for (const r of f.rows){
          if (!r.id){ if (r.tag || r.notes) placeholders++; continue; }
          const tag = normTag(r.tag), n = normNote(r.notes);
          if (tag || n) addAnn(r.id, { from: f.file.name, tag, note: n, hash: r.hash, pid: '' });
        }
        if (f.badRows) note(f.file.name + ': ' + some(f.badRows, 'malformed row', 'malformed rows') + ' (' + [...new Set(f.bad.map(b => b.why))].slice(0, 3).join('; ') + ').');
      }
      if (f.kind === 'account'){
        const d = f.data, mine = signed && isObj(d.account) && String(d.account.membershipId) === me;
        if (signed && !mine){ note(f.file.name + ' is from another Destiny account: only its builds can be imported, as templates.'); plan.foreign.other++; continue; }
        for (const [id, v] of Object.entries(isObj(d.tags) ? d.tags : {}).slice(0, LIMITS.annotations)){
          if (!idOk(id)) continue;
          for (const tag of [].concat(v).map(t => normTag(str(t).toLowerCase())).filter(Boolean)) addAnn(id, { from: f.file.name, tag, note: '', hash: null, pid: '', many: [].concat(v) });
        }
        for (const [id, v] of Object.entries(isObj(d.notes) ? d.notes : {}).slice(0, LIMITS.annotations)){ const n = normNote(v); if (idOk(id) && n) addAnn(id, { from: f.file.name, tag: '', note: n, hash: null, pid: '' }); }
      }
    }
    for (const [id, list] of ann){
      // one source may carry several tags (our own backup); sources are compared as whole records
      const bySrc = new Map();
      for (const s of list){ const k = s.from; const m = bySrc.get(k) || { from: k, tags: [], note: '', hash: s.hash }; if (s.tag && !m.tags.includes(s.tag)) m.tags.push(s.tag); if (s.note && !m.note) m.note = s.note; if (s.hash) m.hash = s.hash; bySrc.set(k, m); }
      let sources = [...bySrc.values()];
      const item = signed ? env.snap.items[id] : null;
      const label = item ? (item.name || 'Item') + ' (' + item.loc + ')' : 'Copy ending ' + id.slice(-4);
      if (!signed){ op('annotations', 'a:' + id, 'unresolved', { title: 'Tag or note', detail: 'Sign in to match it to your gear' }); continue; }
      const wrong = sources.filter(s => s.hash && item && s.hash !== item.hash);
      sources = sources.filter(s => !wrong.includes(s));
      if (!item || !sources.length){
        const why = !item ? 'That exact copy is not in your inventory now' : 'The file names a different item for this copy';
        op('annotations', 'a:' + id, 'unresolved', { title: item ? label : (list[0].from + ': copy ending ' + id.slice(-4)), detail: why });
        const first = list[0]; unresolvedTags[id] = { tag: first.tag, note: first.note, from: first.from };
        continue;
      }
      const mineTags = [].concat(local.tags[id] || []).filter(Boolean), mineNote = str(local.notes[id]);
      // identical sources merge into one
      const distinct = [];
      for (const s of sources) if (!distinct.some(d => same([d.tags.slice().sort(), d.note], [s.tags.slice().sort(), s.note]))) distinct.push(s);
      const disagree = distinct.length > 1 && (new Set(distinct.map(s => s.tags.slice().sort().join()).filter(Boolean)).size > 1 || new Set(distinct.map(s => s.note).filter(Boolean)).size > 1);
      const allTags = [...new Set(distinct.flatMap(s => s.tags))], allNotes = [...new Set(distinct.map(s => s.note).filter(Boolean))];
      const first = { tags: disagree ? [] : allTags, note: disagree ? '' : allNotes[0] || '' };
      const newTag = allTags.filter(t => !mineTags.includes(t)), noteIn = n => !n || mineNote === n || mineNote.split('\n---\n').includes(n);
      const tagConflict = newTag.length > 0 && (mineTags.length > 0 || disagree), noteConflict = !allNotes.every(noteIn) && (!!mineNote || disagree);
      const tagNew = newTag.length > 0 && !mineTags.length && !disagree, noteNew = !!first.note && !mineNote;
      const status = tagConflict || noteConflict ? 'conflict' : tagNew || noteNew ? 'new' : 'unchanged';
      const result = choice => {
        let tags = mineTags.slice(), text = mineNote;
        const take = src => {   // replace with the source's; protective tags you already have always stay
          if (src.tags.length) tags = [...new Set([...mineTags.filter(t => PROTECT.includes(t)), ...src.tags])];
          if (src.note) text = src.note;
        };
        if (choice === 'both'){ tags = [...new Set([...mineTags, ...allTags])]; text = [...new Set([...(mineNote ? mineNote.split('\n---\n') : []), ...allNotes])].join('\n---\n').slice(0, LIMITS.note); }
        else if (choice && choice[0] === 's') take(distinct[+choice.slice(1)] || distinct[0]);
        else { if (tagNew) tags = first.tags.slice(); if (noteNew) text = first.note; }   // 'mine': only fills what is empty
        const out = [];
        if (!same(tags, mineTags)) out.push({ type: 'tag', id, before: local.tags[id], after: tags });
        if (text !== mineNote) out.push({ type: 'note', id, before: local.notes[id], after: text });
        return out;
      };
      const say = s => [s.tags.join(', '), s.note ? '"' + (s.note.length > 80 ? s.note.slice(0, 80) + '…' : s.note) + '"' : ''].filter(Boolean).join(' ');
      const detail = (mineTags.length || mineNote ? 'Here: ' + say({ tags: mineTags, note: mineNote }) + '. ' : '') + distinct.map(s => s.from + ': ' + say(s)).join('. ') + (wrong.length ? '. One file names a different item and was ignored' : '');
      op('annotations', 'a:' + id, status, { title: label, detail, writes: result,
        options: status === 'conflict' ? [{ v: 'mine', label: 'Keep mine' }, { v: 'both', label: 'Keep both' }, ...distinct.map((s, i) => ({ v: 's' + i, label: 'Use ' + s.from }))] : null });
    }
    if (placeholders) note(some(placeholders, 'tag or note carries', 'tags or notes carry') + ' a placeholder id (such as 0), which cannot name a copy you own.');
    if (unknownTags) note(some(unknownTags, 'tag with a value this app does not have was', 'tags with values this app does not have were') + ' left out.');
    if (cut) note(some(cut, 'note was', 'notes were') + ' longer than ' + LIMITS.note + ' characters and shortened.');
    if (plan.foreign.tags) note(some(plan.foreign.tags, 'tag or note in the files belongs', 'tags and notes in the files belong') + ' to another Destiny account. Never imported here.');
    if (plan.sections.annotations.length) note('Tags and notes never lock, unlock, move or delete anything. Favorite and keep also protect a copy from cleanup suggestions; replacing them keeps that protection.');

    /* ---------- builds ---------- */
    const LIO = env.LoadoutIO, L = env.Loadouts, planned = [], keys = new Set();
    let bi = 0;
    // your own backup keeps a build's id when it is free; everything else gets an id made from its content, so a second
    // run of the same preview names the same builds (an interrupted import can be finished without a second copy)
    const taken = new Set((env.builds || []).map(b => b.id));
    const buildId = (fp, i, wanted) => {
      let id = wanted && /^lo_[a-z0-9_]{6,60}$/.test(wanted) && !taken.has(wanted) ? wanted : 'lo_imp_' + fp + '_' + i;
      for (let n = 2; taken.has(id); n++) id = 'lo_imp_' + fp + '_' + i + '_' + n;
      return id;
    };
    const addEntry = (e, from) => {
      const i = bi++;
      const fp = LIO.fingerprint(e.native || e.tpl), key = 'b:' + fp + (e.key ? ':' + e.key : '');
      const name = (e.native || e.tpl).name || 'Build';
      if (keys.has(key)){ op('builds', key + '#' + i, 'unchanged', { title: name, detail: from + ': the same build appears earlier in these files' }); return; }
      keys.add(key);
      const foreign = e.sameAccount === false;
      let mode = 'template', mapping = null, build = null;
      try {
        mapping = LIO.resolve(e, signed && !foreign ? env.snap : null, env.defs || {});
        if (signed && !foreign) mode = e.native && e.format === 'backup' ? 'restore' : (mapping.summary.exact ? 'mapped' : 'template');
        build = signed ? LIO.toSave(e, mapping, mode, { account: env.account, snap: env.snap }) : e.tpl;
      } catch (x){ op('builds', key + '#' + i, 'unresolved', { title: name, detail: from + ': ' + clean(x.message) }); return; }
      if (!signed){ op('builds', key, 'unresolved', { title: 'Build ' + (i + 1), detail: 'Sign in to compare it with your gear and import it' }); return; }
      const dups = LIO.duplicates(e, (env.builds || []).concat(planned));
      const own = !foreign && e.format === 'backup';
      const identical = dups.find(d => d.same || d.why.some(w => /same revision/.test(w)));
      const s = mapping.summary;
      const parts = [from, foreign ? 'another account: as a template, none of its copies' : mode === 'template' ? 'as a template' : mode === 'restore' ? 'your build as it was saved' : s.exact + ' of ' + s.total + ' items are your exact copies',
        s.missing ? s.missing + ' not owned' : '', e.losses.length ? 'not kept: ' + e.losses.slice(0, 2).join('; ') : '', e.unsupported.length ? e.unsupported[0] : ''].filter(Boolean);
      const writes = () => { const b = copy(build); b.id = buildId(fp, i, own ? e.nativeId : null); return [{ type: 'build', id: b.id, before: undefined, after: b }]; };
      if (identical){ op('builds', key, 'unchanged', { title: name, detail: from + ': already saved as "' + identical.name + '"' }); return; }
      planned.push(Object.assign({ id: 'planned-' + i, rev: 1 }, build));
      if (foreign) op('builds', key, 'skipped', { title: name, detail: parts.join('. '), writes, selected: false });
      else if (dups.length) op('builds', key, 'conflict', { title: name, detail: 'Differs from "' + dups[0].name + '" (' + dups[0].why.join(', ') + '). ' + parts.join('. '), selected: false,
        options: [{ v: 'new', label: 'Save as a second copy' }], writes });
      else op('builds', key, 'new', { title: name, detail: parts.join('. '), writes });
    };
    for (const f of use){
      try {
        const ctx = { defs: env.defs || null, account: env.account, manifest: env.manifest, plugCategoryOf: env.plugCategoryOf };
        if (f.kind === 'dim' && f.loadouts.length){
          // with cross save, your linked platforms are the same save: their loadouts are yours (ids still have to match)
          const mineAs = f.loadouts.map(x => env.crossSave && linked.has(x.platformMembershipId) ? Object.assign({}, x, { platformMembershipId: me }) : x);
          for (let k = 0; k < mineAs.length; k += 400){
            const r = LIO.fromObject({ loadouts: mineAs.slice(k, k + 400), tags: [] }, ctx, { source: 'file' });
            for (const e of r.entries) addEntry(e, f.file.name);
          }
        }
        if (f.kind === 'builds'){ const r = LIO.fromObject(f.data, ctx, { source: 'file' }); for (const e of r.entries) addEntry(e, f.file.name); for (const m of r.ignored) note(m); }
        if (f.kind === 'account' && Array.isArray(f.data.builds) && f.data.builds.length){
          const r = LIO.fromObject({ format: 'd2rc.backup', v: 1, account: f.data.account, builds: f.data.builds }, ctx, { source: 'file' });
          for (const e of r.entries) addEntry(e, f.file.name);
        }
      } catch (x){ note(f.file.name + ': builds not read. ' + clean(x.message)); }
    }

    /* ---------- settings ---------- */
    const BO = env.BuildOpt, CLASS = ['Titan', 'Hunter', 'Warlock'];
    const otherSettings = {};
    for (const f of use){
      if (f.kind === 'dim' && f.settings && !signed){ op('settings', 's:dim', 'unresolved', { title: 'DIM settings', detail: 'Sign in to compare them with your settings' }); }
      if (f.kind === 'dim' && f.settings && signed){
        const S = f.settings, evidence = [...f.loadouts.map(x => x.platformMembershipId), ...f.tags.map(x => x.pid), ...f.triumphs.map(x => x.pid)].some(p => p === me || linked.has(p));
        const byClass = isObj(S.loStatConstraintsByClass) ? S.loStatConstraintsByClass : {}, lp = isObj(S.loParameters) ? S.loParameters : {};
        for (const cls of [0, 1, 2]){
          if (!Array.isArray(byClass[cls]) || !byClass[cls].length) continue;
          const mapped = mapStats(byClass[cls], env);
          if (!mapped.order.length){ op('settings', 's:' + cls, 'unsupported', { title: CLASS[cls] + ' optimizer stat targets', detail: 'No stat in it is one of the six armor stats' }); continue; }
          const raw = local.optSettings[cls], base = BO.normalizeSettings(raw || {}, cls);
          const next = copy(base);
          next.order = mapped.order.concat(BO.STATS.filter(x => !mapped.order.includes(x)));
          for (const s of BO.STATS) next.stats[s] = mapped.stats[s] || { min: 0, max: 200, ignore: true };
          if (lp.assumeArmorMasterwork != null) next.upgrades.masterwork = lp.assumeArmorMasterwork >= 3 ? 'assume' : lp.assumeArmorMasterwork === 2 ? 'assume-legendary' : 'current';
          if (typeof lp.autoStatMods === 'boolean') next.autoMods = lp.autoStatMods;
          next.preset = null;
          const after = BO.normalizeSettings(next, cls);
          const status = raw && same(BO.normalizeSettings(raw, cls), after) ? 'unchanged' : raw ? 'conflict' : 'new';
          const text = after.order.filter(s => !after.stats[s].ignore).map(s => s + ' ' + after.stats[s].min + (after.stats[s].max < 200 ? ' to ' + after.stats[s].max : '')).join(', ');
          op('settings', 's:' + cls, status, { title: CLASS[cls] + ' optimizer stat targets', selected: status === 'new' && evidence,
            detail: (raw ? 'Replaces your saved targets. ' : '') + 'From the file, in order: ' + text + (mapped.legacy ? '. Old tier targets were not turned into values' : '') + (evidence ? '' : '. The file holds nothing for this account: check it is yours'),
            writes: () => [{ type: 'opt', id: String(cls), before: raw, after }] });
        }
        const used = new Set(['loStatConstraintsByClass', 'loParameters']);
        const rest = Object.keys(S).filter(k => !used.has(k) && !PRIVATE_SETTING.test(k) && !BAD_KEYS.has(k));
        for (const k of rest.slice(0, 100)){ const v = safeSetting(S[k]); if (v !== undefined) otherSettings[clean(k).slice(0, 60)] = v; }
        if (rest.length) note(some(rest.length, 'DIM setting has', 'DIM settings have') + ' no equivalent here (display options, columns, custom stats and the like). You can keep them in your private archive.');
        const held = Object.keys(S).filter(k => PRIVATE_SETTING.test(k));
        if (held.length) note('Settings that look like security, address or account values are ignored.');
      }
      if (f.kind === 'account' && signed && isObj(f.data.account) && String(f.data.account.membershipId) === me){
        const d = f.data;
        for (const cls of [0, 1, 2]){
          if (!isObj(d.optSettings) || !isObj(d.optSettings[cls])) continue;
          const raw = local.optSettings[cls], after = BO.normalizeSettings(d.optSettings[cls], cls);
          const status = raw && same(BO.normalizeSettings(raw, cls), after) ? 'unchanged' : raw ? 'conflict' : 'new';
          op('settings', 's:' + cls, status, { title: CLASS[cls] + ' optimizer settings', selected: status === 'new', detail: raw ? 'Replaces your saved settings for this class' : 'From your backup', writes: () => [{ type: 'opt', id: String(cls), before: raw, after }] });
        }
        if (isObj(d.rollPrefs)){
          const mine = local.rollPrefs, after = mergePrefs(mine, d.rollPrefs);
          const status = same(mine, after) || (!mine && same(after, mergePrefs(undefined, {}))) ? 'unchanged' : 'new';
          op('settings', 'p:roll', status, { title: 'Favorite and protected copies, your calls', detail: 'Added to what you have here. Nothing you protect is removed', writes: () => [{ type: 'prefs', id: 'rollPrefs', before: mine, after }] });
        }
      }
    }

    /* ---------- searches ---------- */
    const archive = isObj(local.archive) ? local.archive : {};
    const haveS = archive.searches || {};
    const searches = new Map();
    for (const f of use){
      if (f.kind === 'dim') for (const s of f.searches){
        if (signed && !usable(s.pid)){ plan.foreign.searches++; continue; }
        const id = 'q' + fnv(s.type + '|' + s.q);
        const cur = searches.get(id);
        if (!cur || (s.saved && !cur.saved)) searches.set(id, s);
      }
      if (f.kind === 'account' && signed && isObj(f.data.account) && String(f.data.account.membershipId) === me)
        for (const [id, s] of Object.entries((isObj(f.data.archive) && f.data.archive.searches) || {}).slice(0, LIMITS.searches)) if (/^q[\w-]{1,40}$/.test(id) && isObj(s) && typeof s.q === 'string') searches.set(id, { q: clean(s.q).slice(0, 500), saved: s.saved !== false, type: s.type === 'loadout' ? 'loadout' : 'item', lastUsage: s.lastUsage || null });
    }
    for (const [id, s] of searches){
      const section = s.saved ? 'searches' : 'history';
      const odd = predicates(s.q);
      const detail = (s.type === 'loadout' ? 'Loadout search. ' : '') + (odd.length ? 'Uses DIM search words this app does not run (' + odd.slice(0, 5).join(', ') + '): kept as text only' : 'Plain words: you can paste it into the Vault search') + (s.cut ? '. Shortened' : '');
      if (!signed){ op(section, section[0] + ':' + id, 'unresolved', { title: 'Saved search', detail: 'Sign in to import it' }); continue; }
      const rec = { q: s.q, type: s.type, saved: s.saved, lastUsage: s.lastUsage || null };
      const status = haveS[id] ? 'unchanged' : 'new';
      op(section, section[0] + ':' + id, status, { title: s.q, detail, selected: s.saved && status === 'new', writes: () => [{ type: 'search', id, before: haveS[id], after: rec }] });
    }
    if (plan.foreign.searches) note(some(plan.foreign.searches, 'search belongs', 'searches belong') + ' to another account and ' + (plan.foreign.searches === 1 ? 'is' : 'are') + ' not imported.');

    /* ---------- private archive: kept, never used as settings or commands ---------- */
    const parts = { itemHashTags: {}, triumphs: {}, settings: otherSettings, unresolved: unresolvedTags };
    for (const f of use) if (f.kind === 'dim'){
      for (const x of f.hashTags) if (!signed || usable(x.pid)) parts.itemHashTags[x.hash] = { tag: x.tag, note: x.note };
      for (const x of f.triumphs) if (!signed || usable(x.pid)) for (const h of x.hashes) parts.triumphs[h] = 1;
    }
    const restored = new Set();
    for (const f of use) if (f.kind === 'account' && signed && isObj(f.data.account) && String(f.data.account.membershipId) === me){
      const dim = (f.data.archive && f.data.archive.dim) || {};
      for (const part of Object.keys(parts)) if (isObj(dim[part]) && Object.keys(dim[part]).length){
        const clean_ = safeArchive(dim[part]); if (!Object.keys(clean_).length) continue;
        parts[part] = Object.assign({}, clean_, parts[part]); restored.add(part);
      }
    }
    const PART = { itemHashTags: ['Tags on item types', 'This app tags exact copies, not item types'], triumphs: ['Tracked triumphs', 'This app has no triumph tracking'],
      settings: ['Other DIM settings', 'No equivalent here'], unresolved: ['Tags and notes for copies not found', 'Never applied to another copy'] };
    for (const [part, v] of Object.entries(parts)){
      const n = Object.keys(v).length; if (!n) continue;
      const before = (archive.dim || {})[part], after = Object.assign({}, before || {}, v);
      const status = !signed ? 'unresolved' : same(before, after) ? 'unchanged' : 'new';
      op('archive', 'x:' + part, status, { title: PART[part][0] + ' (' + n.toLocaleString() + ')', detail: PART[part][1] + '. Kept privately in this browser if you choose', selected: restored.has(part), writes: () => [{ type: 'archive', id: part, before, after }] });
    }

    plan.profiles = [...prof.values()];
    plan.recon = reconcile(use.filter(f => f.kind === 'csv'), env, signed);
    // what the selected choices would write
    plan.writes = [];
    for (const s of SECTIONS){
      if ((choices.include || {})[s] === false) continue;
      for (const x of plan.sections[s]) if (x.selected) plan.writes.push(...x.writes);
    }
    plan.counts = Object.fromEntries(SECTIONS.map(s => [s, plan.sections[s].reduce((a, x) => (a[x.status]++, a), Object.fromEntries(STATUSES.map(k => [k, 0])))]));
    plan.signature = signature(plan.writes);
    return plan;
  }
  // timestamps a build gets while it is prepared are not part of what you agreed to
  function signature(writes){
    return fnv(stable(writes.map(w => w.type === 'build' ? Object.assign({}, w, { after: Object.assign({}, w.after, { provenance: null, createdAt: null, updatedAt: null }) }) : w)));
  }
  function mapStats(list, env){
    const names = Object.fromEntries(Object.entries({ Weapons: 2996146975, Health: 392767087, Class: 1943323491, Grenade: 1735777505, Super: 144602215, Melee: 4244567218 }).map(([k, v]) => [v, k]));
    const order = [], stats = {};
    let legacy = false;
    for (const c of list.slice(0, 12)){
      const n = isObj(c) && names[hashOk(c.statHash)];
      if (!n || stats[n]) continue;
      const num = v => Number.isFinite(v) ? Math.max(0, Math.min(200, Math.round(v))) : null;
      if ((c.minTier != null && c.minStat == null) || (c.maxTier != null && c.maxStat == null)) legacy = true;
      const min = num(c.minStat), max = num(c.maxStat);
      order.push(n); stats[n] = { min: min == null ? 0 : min, max: max == null ? 200 : max, ignore: false };
    }
    return { order, stats, legacy };
  }
  // a DIM setting kept in the archive: plain bounded values only
  function safeSetting(v, d){
    d = d || 0;
    if (v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v))) return v;
    if (typeof v === 'string') return v.length <= 200 && !/https?:|bearer |\d{15,}/i.test(v) ? v : undefined;
    if (d > 3) return undefined;
    if (Array.isArray(v)) return v.slice(0, 100).map(x => safeSetting(x, d + 1)).filter(x => x !== undefined);
    if (isObj(v)){ const o = {}; for (const k of Object.keys(v).slice(0, 100)){ if (PRIVATE_SETTING.test(k) || BAD_KEYS.has(k)) continue; const x = safeSetting(v[k], d + 1); if (x !== undefined) o[k] = x; } return o; }
    return undefined;
  }
  // an archive part from a backup: ids and hashes as keys, plain bounded values
  function safeArchive(v){
    const o = {};
    for (const k of Object.keys(v).slice(0, LIMITS.annotations)){ if (BAD_KEYS.has(k) || !/^[\w.-]{1,60}$/.test(k)) continue; const x = safeSetting(v[k]); if (x !== undefined) o[k] = x; }
    return o;
  }
  // search words only DIM understands. The text is only ever shown, never run.
  function predicates(q){
    const out = [];
    for (const m of str(q).match(/-?[a-z]+:[^\s()]*/gi) || []) out.push(m.slice(0, 30));
    if (/(^|\s)(or|and|not)(\s|$)/i.test(q)) out.push('and / or / not');
    if (/[()]/.test(q)) out.push('brackets');
    if (/(^|\s)-\S/.test(q) && !out.some(x => x.startsWith('-'))) out.push('exclusions');
    return [...new Set(out)];
  }
  // protections and favorites are only ever added
  function mergePrefs(mine, theirs){
    const m = isObj(mine) ? mine : {}, t = isObj(theirs) ? theirs : {};
    const ids = o => Object.fromEntries(Object.entries(isObj(o) ? o : {}).filter(([k]) => idOk(k)).slice(0, LIMITS.annotations));
    const out = Object.assign({}, m);
    out.fav = Object.assign(ids(t.fav), m.fav || {});
    out.protect = Object.assign(ids(t.protect), m.protect || {});
    out.override = Object.assign(ids(t.override), m.override || {});
    out.activities = (m.activities && m.activities.length) ? m.activities : (Array.isArray(t.activities) ? t.activities.filter(x => typeof x === 'string').slice(0, 20) : []);
    return out;
  }

  /* ===================== spreadsheet reconciliation: a comparison, never a change ===================== */
  function reconcile(csvs, env, signed){
    const out = [];
    for (const f of csvs){
      const r = { file: f.file.name, category: CSV_KIND[f.category], rows: f.rows.length, duplicates: 0, noId: 0, bad: f.badRows, signed, matched: 0, changed: 0, missing: 0, notListed: null, differences: [], more: 0 };
      const ids = new Map();
      for (const x of f.rows){ if (!x.id){ r.noId++; continue; } if (ids.has(x.id)) r.duplicates++; else ids.set(x.id, x); }
      r.unique = ids.size;
      if (signed){
        const diff = (name, what) => { if (r.differences.length < LIMITS.listed) r.differences.push({ name, what }); else r.more++; };
        for (const [id, x] of ids){
          const it = env.snap.items[id];
          if (!it){ r.missing++; diff(x.name || 'Item', 'Not in your inventory now'); continue; }
          if (it.hash !== x.hash){ r.changed++; diff(x.name || it.name, 'This copy is now ' + (it.name || 'another item')); continue; }
          r.matched++;
          const w = [];
          if (x.power != null && it.power && x.power !== it.power) w.push('power ' + x.power + ' in the file, ' + it.power + ' now');
          if (x.tier != null && it.tier && x.tier !== it.tier) w.push('tier ' + x.tier + ' in the file, ' + it.tier + ' now');
          if (x.owner){
            const was = /^vault/i.test(x.owner) ? 'Vault' : x.owner.replace(/\(.*$/, '').trim(), now = it.postmaster ? it.loc : it.charId ? it.loc.replace(/ \(equipped\)$/, '') : 'Vault';
            if (!now.toLowerCase().includes(was.toLowerCase())) w.push('in ' + was + ' in the file, ' + now + ' now');
          }
          if (x.equipped != null && x.equipped !== it.equipped) w.push(x.equipped ? 'equipped in the file, not now' : 'equipped now, not in the file');
          const plugs = (env.snap.sockets[id] || []).filter(Boolean);
          const names = env.plugNames ? plugs.map(h => env.plugNames[h]) : null;
          if (names && x.selected.length && names.length && names.every(n => n != null)){
            const gone = x.selected.filter(n => !names.some(m => m.toLowerCase() === n.toLowerCase()));
            if (gone.length) w.push('selected in the file but not now: ' + gone.slice(0, 4).join(', '));
          }
          if (w.length) diff(it.name || x.name, w.join('; '));
        }
        const type = ITEM_TYPE[f.category];
        r.notListed = Object.values(env.snap.items).filter(i => i.it === type && !ids.has(i.id)).length;
      }
      out.push(r);
    }
    return out;
  }

  /* ===================== commit, resume, undo =====================
     io: { owner, check() (throws when the account changed), store (Loadouts store), storage (localStorage),
       kv: {get, set}, lock(name, fn), now() }
     A journal of before and after values is saved first. Each change is made only while the current value is still the
     one the preview saw, so a crash can be finished or undone from what is there, and an undo never overwrites a later edit. */
  const JOURNAL = owner => 'd2rcImport:' + owner, ARCHIVE = owner => 'd2rcArchive:' + owner;
  const MAPS = { tag: 'tags', note: 'notes' };
  async function journal(io){ const j = await io.kv.get(JOURNAL(io.owner)); return j && j.owner === io.owner && Array.isArray(j.txns) ? j : { owner: io.owner, txns: [] }; }
  async function saveTxn(io, txn){
    const j = await journal(io);
    j.txns = [txn, ...j.txns.filter(t => t.id !== txn.id)].sort((a, b) => b.at - a.at).slice(0, LIMITS.history);
    await io.kv.set(JOURNAL(io.owner), j);
  }
  const readJson = (io, key, fallback) => { const t = io.storage.getItem(key); if (!t) return fallback; let v; try { v = JSON.parse(t); } catch { throw new Error('The saved ' + key + ' cannot be read. Nothing was changed.'); } return isObj(v) ? v : fallback; };

  /* Move every write to its other side. dir 'do': before -> after; 'undo': after -> before. A value that is neither is
     left alone and counted. Returns { done, already, kept }. */
  async function apply(io, txn, dir){
    const res = { done: 0, already: 0, kept: 0 };
    const from = w => dir === 'do' ? w.before : w.after, to = w => dir === 'do' ? w.after : w.before;
    // every value check reads at the moment of writing; empty and absent are the same
    const norm = (w, v) => (v === null || v === '' || (Array.isArray(v) && !v.length)) ? undefined : v;
    const decide = (w, cur) => { if (same(norm(w, cur), norm(w, to(w)))){ res.already++; return false; } if (!same(norm(w, cur), norm(w, from(w)))){ res.kept++; return false; } res.done++; return true; };
    const of = t => txn.writes.filter(w => w.type === t);
    // builds first when making them (protection is recorded before anything else), last when undoing
    const builds = async () => {
      for (const w of of('build')){
        io.check();
        const cur = await io.store.get(io.owner, w.id);
        if (dir === 'do'){
          if (cur){ if (cur.provenance && cur.provenance.importTxn) res.already++; else res.kept++; continue; }
          const b = copy(w.after); b.provenance = Object.assign({}, b.provenance, { importTxn: txn.id });
          const saved = await io.store.save(io.owner, b, { mode: 'new' });
          // the journal finds builds by id: one saved under another id could not be undone
          if (saved.id !== w.id){ await io.store.remove(io.owner, saved.id, saved.rev); throw new Error('A build could not be saved under its planned id'); }
          res.done++;
        } else {
          if (!cur){ res.already++; continue; }
          if (cur.rev !== 1 || !cur.provenance || cur.provenance.importTxn !== txn.id){ res.kept++; continue; }   // edited since, or another import's: left
          await io.store.remove(io.owner, w.id, cur.rev); res.done++;
        }
      }
    };
    if (dir === 'do') await builds();
    for (const [type, key] of Object.entries(MAPS)){
      const list = of(type); if (!list.length) continue;
      io.check();
      const map = readJson(io, key, {});
      let n = 0;
      for (const w of list){ if (!decide(w, map[w.id])) continue; const v = to(w); if (norm(w, v) === undefined) delete map[w.id]; else map[w.id] = v; n++; }
      if (n) io.storage.setItem(key, JSON.stringify(map));
    }
    if (of('opt').length){
      io.check();
      const all = readJson(io, 'optSettings', { v: 1, owners: {} }); if (!isObj(all.owners)) all.owners = {};
      const mine = all.owners[io.owner] || {};
      let n = 0;
      for (const w of of('opt')){ if (!decide(w, mine[w.id])) continue; if (to(w) === undefined) delete mine[w.id]; else mine[w.id] = to(w); n++; }
      if (n){ all.owners[io.owner] = mine; io.storage.setItem('optSettings', JSON.stringify(all)); }
    }
    for (const w of of('prefs')){
      io.check();
      const cur = io.storage.getItem('rollPrefs') ? readJson(io, 'rollPrefs', undefined) : undefined;
      if (!decide(w, cur)) continue;
      if (to(w) === undefined) io.storage.removeItem('rollPrefs'); else io.storage.setItem('rollPrefs', JSON.stringify(to(w)));
    }
    if (of('search').length || of('archive').length){
      io.check();
      const rec = (await io.kv.get(ARCHIVE(io.owner))) || {};
      const next = rec.owner === io.owner ? rec : { owner: io.owner, searches: {} };
      next.searches = next.searches || {}; next.dim = next.dim || {};
      let n = 0;
      for (const w of txn.writes){
        const bag = w.type === 'search' ? next.searches : w.type === 'archive' ? next.dim : null;
        if (!bag || !decide(w, bag[w.id])) continue;
        if (to(w) === undefined) delete bag[w.id]; else bag[w.id] = to(w);
        n++;
      }
      if (n) await io.kv.set(ARCHIVE(io.owner), next);
    }
    if (dir === 'undo') await builds();
    return res;
  }

  /* writes = plan.writes of a plan whose signature you confirmed against a fresh read (the page does that). */
  async function commit(io, writes, meta){
    if (!writes.length) throw new Error('Nothing is selected');
    return io.lock('d2rc-import:' + io.owner, async () => {
      io.check();
      const open = (await journal(io)).txns.find(t => t.state === 'committing' || t.state === 'undoing');
      if (open) throw new Error('An earlier import was interrupted. Finish or undo it first.');
      const txn = { id: 'imp' + io.now().toString(36) + Math.random().toString(36).slice(2, 8), at: io.now(), state: 'committing', files: (meta && meta.files) || [], summary: tally(writes), writes: copy(writes) };
      // JSON drops "undefined": a missing before means there was nothing
      await saveTxn(io, txn);
      let res;
      try { res = await apply(io, txn, 'do'); }
      catch (e){
        let back = null;
        try { io.check(); back = await apply(io, txn, 'undo'); txn.state = 'rolledback'; await saveTxn(io, txn); }
        catch { /* stays 'committing': the page offers Finish or Undo */ }
        const err = new Error(clean(e && e.message) + (back ? '. Nothing from this import was kept.' : '. The import is unfinished: finish or undo it.'));
        err.rolledBack = !!back; throw err;
      }
      txn.state = 'committed'; txn.result = res;
      await saveTxn(io, txn);
      return { txn, result: res };
    });
  }
  async function finish(io, id){
    return io.lock('d2rc-import:' + io.owner, async () => {
      io.check();
      const txn = (await journal(io)).txns.find(t => t.id === id);
      if (!txn || txn.state !== 'committing') throw new Error('There is nothing to finish');
      const res = await apply(io, txn, 'do');
      txn.state = 'committed'; txn.result = res; await saveTxn(io, txn);
      return { txn, result: res };
    });
  }
  async function undo(io, id){
    return io.lock('d2rc-import:' + io.owner, async () => {
      io.check();
      const txn = (await journal(io)).txns.find(t => t.id === id);
      if (!txn || !['committed', 'committing', 'undoing'].includes(txn.state)) throw new Error('There is nothing to undo');
      txn.state = 'undoing'; await saveTxn(io, txn);
      const res = await apply(io, txn, 'undo');
      txn.state = 'undone'; txn.undone = res; await saveTxn(io, txn);
      return { txn, result: res };
    });
  }
  const KIND = { tag: 'tags', note: 'notes', build: 'builds', opt: 'optimizer settings', prefs: 'protection preferences', search: 'searches', archive: 'archive parts' };
  const tally = writes => writes.reduce((a, w) => (a[KIND[w.type]] = (a[KIND[w.type]] || 0) + 1, a), {});
  /* counts only: no names, ids, notes or file contents */
  function report(plan, outcome){
    return { app: 'D2 Roll Check', report: 'import', v: 1, at: new Date().toISOString(), files: plan.files.map(f => f.kind),
      counts: plan.counts, foreign: plan.foreign, reconciliation: plan.recon.map(r => ({ category: r.category, rows: r.rows, unique: r.unique, duplicates: r.duplicates, noId: r.noId, malformed: r.bad, matched: r.matched, changed: r.changed, missing: r.missing, notListed: r.notListed, differences: r.differences.length + r.more })),
      written: tally(plan.writes), outcome: outcome || null };
  }

  /* ===================== this app's own private backup ===================== */
  function accountBackup(env){
    const owned = new Set([...Object.keys((env.snap && env.snap.items) || {}), ...(env.ownedIds || [])]);
    for (const b of env.builds || []) for (const x of b.items || []) if (x.id) owned.add(String(x.id));
    const mine = m => Object.fromEntries(Object.entries(m || {}).filter(([id]) => owned.has(id)));
    const a = isObj(env.local.archive) ? env.local.archive : {};
    return env.LoadoutIO.scrubSecrets({ format: FORMAT, v: 1, private: true, app: 'D2 Roll Check', exportedAt: new Date().toISOString(),
      warning: 'Private: your builds, tags, notes and item ids. Keep it to yourself.',
      account: { membershipType: +env.account.membershipType || 0, membershipId: String(env.account.membershipId) },
      builds: (env.builds || []).map(b => env.Loadouts.normalize(b)), tags: mine(env.local.tags), notes: mine(env.local.notes),
      optSettings: env.local.optSettings || {}, rollPrefs: env.local.rollPrefs || null, archive: { searches: a.searches || {}, dim: a.dim || {} } });
  }

  root.Migration = { VERSION, LIMITS, FORMAT, TAGS, SECTIONS, STATUSES, JOURNAL, ARCHIVE, parseCsv, csvKind, readCsv, readDim, readFile,
    analyze, signature, reconcile, predicates, mergePrefs, safeSetting, commit, finish, undo, journal, report, accountBackup, tally };
  if (typeof module === 'object' && module.exports) module.exports = root.Migration;
})(typeof window !== 'undefined' ? window : globalThis);
