/* Parses the files chosen in the import center off the page (05I). In: { v, files: [{ name, text }] }. Out:
   { type: 'progress', i, name, part } while reading, then { type: 'done', parsed }. The page cancels by terminating
   this worker. No requests, no storage. v is the build id, so the scripts it loads match the page. */
'use strict';
onmessage = e => {
  const { v, files } = e.data || {};
  try {
    if (!self.Migration){ const q = v ? '?v=' + encodeURIComponent(v) : ''; importScripts('loadoutio.js' + q, 'migration.js' + q); }
    const parsed = (files || []).map((f, i) => {
      postMessage({ type: 'progress', i, name: f.name, part: 0 });
      return self.Migration.readFile(f.name, f.text, { safeParse: self.LoadoutIO.safeParse, progress: part => postMessage({ type: 'progress', i, name: f.name, part }) });
    });
    postMessage({ type: 'done', parsed });
  } catch (x){ postMessage({ type: 'failed', error: String((x && x.message) || x).slice(0, 200) }); }
};
