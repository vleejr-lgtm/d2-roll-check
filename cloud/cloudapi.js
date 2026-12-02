/* The browser side of the app worker's API (window.CloudApi, 05I). Same origin only. The session is an HttpOnly cookie
   this script never sees; it holds only the CSRF token the server hands out, in memory. No page loads it yet. */
(function(root){
  'use strict';
  function createApi(o){
    o = o || {};
    const f = o.fetch || ((u, i) => root.fetch(u, i));
    let csrf = '', owner = '';
    async function call(method, path, body){
      const headers = {};
      if (csrf) headers['X-D2RC-CSRF'] = csrf;
      if (owner) headers['X-D2RC-Owner'] = owner;
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      let r, data = null;
      try { r = await f((o.base || '') + path, { method, headers, credentials: 'same-origin', cache: 'no-store', redirect: 'error', body: body === undefined ? undefined : JSON.stringify(body) }); data = await r.json(); }
      catch (e){ const err = new Error('The cloud service could not be reached'); err.offline = true; err.cause = e; throw err; }
      return { status: r.status, data };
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
      get: path => call('GET', path),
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
