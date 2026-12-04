/* Shared compact stat row (05J, window.StatView): six armor stats in game order as icon + number, plus a total.
   Presentation only: no stat arithmetic beyond the plain sum of the six values it is given, no requests.
   Names and icons come from the shared manifest definitions the page already holds (statDefs: hash -> definition).
   A raw numeric hash is never shown to a player: stored keys such as "Stat 144602215" are mapped through the
   verified six hashes (ModRules.RULES.statHash), anything else shows a neutral readable word. */
(function(root){
  'use strict';
  // The authoritative stat names, hashes and order are ModRules (modrules.js, 05C/05D): no copy is kept here.
  const MR = () => root.ModRules || (typeof require === 'function' ? require('./modrules.js') : null);
  const HASH = () => MR().RULES.statHash, ORDER = () => MR().RULES.stats, BY_HASH = () => MR().STAT_OF;
  const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  // "Stat 144602215", "144602215" or a name -> { name, hash|null }
  function norm(key){
    const k = String(key == null ? '' : key).trim();
    const m = /^(?:Stat\s+)?(\d{6,})$/i.exec(k);
    if (m) return BY_HASH()[m[1]] ? { name: BY_HASH()[m[1]], hash: +m[1] } : { name: 'Other stat', hash: +m[1] };
    return { name: k, hash: HASH()[k] || null };
  }
  function split(values){
    const six = {}, other = [];
    for (const [k, v] of Object.entries(values || {})){ const n = norm(k); if (HASH()[n.name]) six[n.name] = +v; else other.push([n.name, +v]); }
    return { six, other };
  }
  function iconOf(defs, name, src){
    const d = defs && HASH()[name] && defs[HASH()[name]];
    const p = d && d.displayProperties;
    return p && p.hasIcon !== false && p.icon ? (src ? src(p.icon) : p.icon) : '';
  }
  /* values: { name or "Stat <hash>": number }. opts: defs, src (icon path -> url), total (default true), label (accessible prefix) */
  function html(values, opts){
    opts = opts || {};
    const { six, other } = split(values);
    const have = ORDER().filter(n => six[n] != null);
    const cells = ORDER().map(n => {
      if (six[n] == null) return '';
      const v = six[n], ic = iconOf(opts.defs, n, opts.src);
      const mk = opts.mark && opts.mark[n];
      return '<span class="sv-s' + (v >= 100 ? ' sv-hi' : '') + (mk ? ' sv-m-' + mk : '') + '" tabindex="0" role="text" title="' + esc(n) + '" aria-label="' + esc(n + ' ' + v + (v >= 100 ? ', at least 100' : '') + (mk === 'a' ? ', archetype stat' : mk === 't' ? ', tertiary stat' : '')) + '">' +
        (ic ? '<img class="sv-i" decoding="async" loading="lazy" src="' + esc(ic) + '" alt=""><span class="sv-sr">' + esc(n) + '</span> ' : '<span class="sv-n">' + esc(n) + '</span> ') + '<b>' + v + '</b></span>';   // the name is always in the text (visually hidden beside an icon): screen readers, copy and search find it
    }).join('');
    // the total only with all six values: never a sum of partial data
    const sum = have.reduce((a, n) => a + six[n], 0), shown = opts.totalValue != null ? opts.totalValue : sum;
    const tot = opts.total !== false && have.length === 6 ? '<span class="sv-t" title="Total of the six stats" aria-label="Total ' + shown + '">Total <b>' + shown + '</b></span>' : '';
    const rest = other.map(([n, v]) => '<span class="sv-s sv-o" title="' + esc(n) + '"><span class="sv-n">' + esc(n) + '</span><b>' + v + '</b></span>').join('');
    return '<div class="sv-row" role="group" aria-label="' + esc(opts.label || 'Armor stats') + '">' + cells + tot + rest + '</div>';
  }
  const api = { norm, split, html };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.StatView = api;
})(typeof window !== 'undefined' ? window : globalThis);
