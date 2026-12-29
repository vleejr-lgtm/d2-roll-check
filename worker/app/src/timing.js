// Phase 0 instrumentation (docs/05m-phase0-instrumentation.md): how long a private Bungie read or item action spends
// in this Worker, in D1 and waiting for Bungie, reported in a Server-Timing header. Measurement only: every query and
// request is the same object's same call with the same arguments, its result and its errors pass through unchanged,
// nothing is added, retried or awaited twice, and a fault in the bookkeeping is swallowed. The header carries durations,
// counts and a fixed cache word: never an id, a path, a token or a body.
// Workers advance the clock only across I/O, so these are waiting times; CPU time cannot be measured from inside.

// Cloudflare's cache words. Anything else (or no header) is reported as NONE.
const CACHE = new Set(['HIT', 'MISS', 'EXPIRED', 'STALE', 'BYPASS', 'REVALIDATED', 'UPDATING', 'DYNAMIC']);

export function startTiming(deps, env){
  const safe = fn => { try { fn(); } catch { /* measuring never changes a request */ } };
  // a clock that fails gives no number, never an error: every duration below is added only when it is one
  const now = () => { try { return deps.now(); } catch { return NaN; } };
  const since = a => { const d = now() - a; return Number.isFinite(d) ? d : 0; };
  const t = { start: now(), d1n: 0, d1ms: 0, sqln: 0, sqlms: 0, calls: {}, cache: null, age: null, maxAge: null, item: false };

  // one round trip to D1: how long it took, and the SQL time where D1 reports it (run, all and batch)
  async function d1(fn){
    const a = now();
    try {
      const out = await fn();
      safe(() => { for (const r of Array.isArray(out) ? out : [out]){ const ms = r && r.meta && r.meta.duration; if (Number.isFinite(ms)){ t.sqln++; t.sqlms += ms; } } });
      return out;
    } finally { safe(() => { t.d1n++; t.d1ms += since(a); }); }
  }
  const statement = raw => ({
    d1raw: raw,
    bind: (...a) => statement(raw.bind(...a)),
    first: (...a) => d1(() => raw.first(...a)),
    run: (...a) => d1(() => raw.run(...a)),
    all: (...a) => d1(() => raw.all(...a)),
    raw: (...a) => d1(() => raw.raw(...a))
  });
  const db = env.DB && {
    prepare: sql => statement(env.DB.prepare(sql)),
    batch: list => d1(() => env.DB.batch(list.map(s => (s && s.d1raw) || s))),
    exec: (...a) => d1(() => env.DB.exec(...a))
  };
  const timedEnv = db ? Object.create(env, { DB: { value: db } }) : env;

  // one call to Bungie. A write is the POST of an item action, a token call renews the grant, everything else is a
  // read: before a write that is the preflight.
  const timedDeps = Object.assign({}, deps, { fetch: async (url, init) => {
    const a = now();
    let kind = 'read';
    safe(() => { if (init && init.method === 'POST') kind = String(url).includes('/Actions/') ? 'write' : 'token'; });
    try {
      const res = await deps.fetch(url, init);
      safe(() => {
        // the player's own account reads only (a public definition has its own caching and would hide theirs), and
        // all three indicators from that one answer: a header it does not send is not carried over from an earlier one
        if (kind !== 'read' || !(init && init.headers && init.headers.Authorization)) return;
        // of an item change the item read is what matters; the character list, when it is asked for as well, comes after it
        if (t.item) return;
        t.item = /\/Item\/\d+\//.test(String(url));
        const h = res.headers, word = String(h.get('CF-Cache-Status') || '').toUpperCase(), age = h.get('Age');
        const m = /(?:^|[,\s])max-age=(\d{1,7})/.exec(h.get('Cache-Control') || '');
        const next = { cache: CACHE.has(word) ? word : 'NONE', age: age && /^\d{1,7}$/.test(age) ? +age : null, maxAge: m ? +m[1] : null };
        Object.assign(t, next);
      });
      return res;
    } finally { safe(() => { const c = t.calls[kind] || (t.calls[kind] = [0, 0]); c[0]++; c[1] += since(a); }); }
  } });

  function build(){
    const total = now() - t.start;
    const out = (Number.isFinite(total) ? ['worker;dur=' + Math.round(total)] : []).concat('d1;dur=' + Math.round(t.d1ms) + ';desc="' + t.d1n + '"');
    if (t.sqln) out.push('d1sql;dur=' + (Math.round(t.sqlms * 10) / 10) + ';desc="' + t.sqln + '"');
    for (const [k, [n, ms]] of Object.entries(t.calls)) out.push(k + ';dur=' + Math.round(ms) + ';desc="' + n + '"');
    if (t.cache) out.push('cache;desc="' + t.cache + '"');
    if (t.age != null) out.push('cacheage;dur=' + t.age);
    if (t.maxAge != null) out.push('cachemax;dur=' + t.maxAge);
    return out.join(', ');
  }
  function header(){ try { return build(); } catch { return ''; } }
  // runs one request handler; adds the header to its answer or remembers it on the error it threw
  async function run(fn){
    let res;
    try { res = await fn(); }
    catch (e){ safe(() => { const v = header(); if (v && e && typeof e === 'object') e.serverTiming = v; }); throw e; }
    try {
      const v = header(); if (!v) return res;
      const h = new Headers(res.headers); h.set('Server-Timing', v);
      return new Response(res.body, { status: res.status, statusText: res.statusText, headers: h });
    } catch { return res; }
  }
  return { env: timedEnv, deps: timedDeps, header, run };
}
