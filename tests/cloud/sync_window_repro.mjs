// Diagnosis of the intermittent sync_tests.mjs failure (05I, docs/05i-checkpoint-5-review.md section 27): its
// section 8 sends 61 pushes and expects the 61st to be rate limited. The limit counts in fixed 60 second windows of
// the clock (limits.js: floor(now / 60 s)), and the test clock follows real time. If a window boundary falls inside
// the loop, the count restarts and the 61st answers 413 (its oversized body is read) instead of 429. This runs the
// same steps twice: starting 0.5 s before a boundary (the failure, reproduced on purpose) and right after one.
// By hand: node tests/cloud/sync_window_repro.mjs. Not part of the suite.
import { world } from './harness.mjs';
const W = await world();
async function run(label, msIntoWindow){
  await W.reset();
  const a = await W.signIn('100'); await a.post('/api/settings/game-changes', { owner: a.owner, on: true });
  const s = (await a.get('/api/sync/state')).json;
  // place the test clock msIntoWindow into a window: W.now() = Date.now() + offset
  const now = Date.now(); W.offset = (60e3 - (now % 60e3)) + msIntoWindow - 60e3;
  const t0 = W.now();
  for (let i = 0; i < 60; i++) await a.post('/api/sync/push', { owner: a.owner, epoch: s.epoch, cursor: s.head, ops: [] });
  const crossed = Math.floor(W.now() / 60e3) !== Math.floor(t0 / 60e3);
  const r = await a.post('/api/sync/push', 'x'.repeat(600 * 1024));
  console.log(label.padEnd(44), 'window boundary crossed:', crossed, ' 61st push:', r.status, (r.json || {}).error);
}
await run('starting 0.5 s before a window boundary', 59500);
await run('starting right after a window boundary', 100);
await W.mf.dispose();
