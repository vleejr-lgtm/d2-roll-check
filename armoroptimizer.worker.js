/* Armor Optimizer worker (Task 05C). Runs one shard of a search off the page: the same armoroptimizer.js the page
   and the tests use. Messages in: {type: 'run', job, input, shard: {part, of}, build} and {type: 'cancel', job}.
   Out: {type: 'progress', job, fraction, nodes} about every 150 ms, {type: 'done', job, partial}, {type: 'error'}.
   Works in slices of about 25 ms and yields between them, so a cancel message is read promptly (the page can also
   terminate the worker). Reads nothing, stores nothing, sends nothing anywhere but back to the page. */
'use strict';
let current = 0;
self.onmessage = e => {
  const m = e.data || {};
  if (m.type === 'cancel'){ if (m.job === current) current = -1; return; }
  if (m.type !== 'run') return;
  current = m.job;
  try {
    if (!self.ArmorOptimizer){ const v = m.build ? '?v=' + encodeURIComponent(m.build) : ''; importScripts('modrules.js' + v, 'armoroptimizer.js' + v); }
    const A = self.ArmorOptimizer;
    const P = A.prepare(m.input);
    if (!P.ok){ self.postMessage({ type: 'error', job: m.job, message: (P.errors || []).join('; ') }); return; }
    const S = A.createSearch(P, m.shard || { part: 0, of: 1 });
    let lastPost = 0;
    const tick = () => {
      if (current !== m.job) return;   // cancelled or replaced: stop quietly
      const t0 = Date.now();
      while (Date.now() - t0 < 25){ if (S.step(5000)) break; }
      const now = Date.now();
      if (S.done){ self.postMessage({ type: 'done', job: m.job, partial: S.partial() }); return; }
      if (now - lastPost > 150){ lastPost = now; self.postMessage({ type: 'progress', job: m.job, fraction: S.progress(), nodes: S.partial().stats.nodes }); }
      setTimeout(tick, 0);
    };
    tick();
  } catch (err){ self.postMessage({ type: 'error', job: m.job, message: String(err && err.message || err) }); }
};
