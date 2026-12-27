/* The browser side of the app worker's API (window.CloudApi, 05I). Same origin only. The session is an HttpOnly cookie
   this script never sees; it holds only the CSRF token the server hands out, in memory. No page loads it yet. */
(function(root){
  'use strict';
  function createApi(o){
    o = o || {};
    const f = o.fetch || ((u, i) => root.fetch(u, i));
    let csrf = '', owner = '';
    // 05L: a read gives up after a while (some mobile browsers leave a request pending for good); the answer is "could not be reached",
    // flagged timeout. Writes (POST) are never cut short here: their outcome would be unknown, and sync reads state back before it resends.
    const limit = ms => { const v = ms || o.timeout || 15000; return typeof root.timeoutMs === 'function' ? root.timeoutMs(v) : v; };
    async function call(method, path, body, ms){
      const headers = {};
      if (csrf) headers['X-D2RC-CSRF'] = csrf;
      if (owner) headers['X-D2RC-Owner'] = owner;
      // the number of the sync rules this page follows (cloudsync.js), the same for everybody. Raise it only when the server has to tell
      // pages with new rules from pages with old ones (worker/app/src/protocol.js)
      if (path.startsWith('/api/sync/')) headers['X-D2RC-Sync'] = '2';
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      let r, data = null;
      const ctl = method === 'GET' && typeof AbortController === 'function' ? new AbortController() : null;
      const tm = ctl ? setTimeout(() => ctl.abort(), limit(ms)) : 0;
      try { r = await f((o.base || '') + path, { method, headers, credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: ctl ? ctl.signal : undefined, body: body === undefined ? undefined : JSON.stringify(body) }); data = await r.json(); }
      catch (e){
        const timedOut = !!(ctl && ctl.signal.aborted);
        const err = new Error(timedOut ? 'The cloud service did not answer in time' : 'The cloud service could not be reached'); err.offline = true; if (timedOut) err.timeout = true; err.cause = e; throw err;
      }
      finally { clearTimeout(tm); }
      let timing = null; try { timing = r.headers.get('Server-Timing'); } catch { /* measurement only */ }
      return { status: r.status, data, timing };
    }
    const q = obj => '?' + new URLSearchParams(Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, String(v)]))).toString();
    return {
      async session(){
        const r = await call('GET', '/api/session');
        if (r.status !== 200){ csrf = ''; owner = ''; return { signedIn: false }; }
        csrf = r.data.csrf || ''; owner = r.data.owner || '';
        return r.data;
      },
      state: () => call('GET', '/api/sync/state'),
      pull: p => call('GET', '/api/sync/pull' + q(p)),
      push: body => call('POST', '/api/sync/push', body),
      get: (path, ms) => call('GET', path, undefined, ms),
      post: (path, body) => call('POST', path, body === undefined ? {} : body),
      // clear the in-memory CSRF token only once the server actually confirms the session is gone (checkpoint 5,
      // L1): on a failure the page keeps working and a retry still carries a token the live session accepts,
      // instead of every further call failing on a mismatch this page can no longer explain
      async logout(){ const r = await call('POST', '/api/auth/logout', {}); if (r.status === 200){ csrf = ''; owner = ''; } return r; }
    };
  }
  root.CloudApi = { createApi };
  if (typeof module === 'object' && module.exports) module.exports = root.CloudApi;
})(typeof window !== 'undefined' ? window : globalThis);
