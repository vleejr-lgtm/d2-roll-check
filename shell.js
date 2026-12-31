/* D2 Command Center app shell: grouped sidebar navigation, compact header, account menu, mobile drawer.
   Loaded in <head> on every page. It only adds elements and moves existing header controls into new containers:
   every existing ID, data hook and listener stays as it is (the old header nav stays in the DOM, hidden by CSS).
   localStorage navCollapsed = '1' keeps the sidebar collapsed (icons only). */
(function(){
  const root = document.documentElement;
  const ver = (() => { try { return (new URL(document.currentScript.src).searchParams.get('v') || '').replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 40); } catch { return ''; } })();
  const q = ver ? '?v=' + ver : '';
  const lsGet = k => { try { return localStorage.getItem(k); } catch { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
  root.classList.add('has-shell');
  if (lsGet('navCollapsed') === '1') root.classList.add('sn-collapsed');
  if (window.self !== window.top) root.classList.add('in-frame');   // hidden labeler frames: no shell work

  const I = {
    ext: '<path d="M14 4h6v6M20 4l-9 9M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>',
    dim: '<path d="M12 3v12M7 10l5 5 5-5M4 20.5h16"/>',
    migrate: '<path d="M12 15V3M7 8l5-5 5 5M4 14v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5"/>',
    signin: '<path d="M14 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M9.5 17l5-5-5-5M14.5 12H3"/>',
    collapse: '<path d="m11 17-5-5 5-5M18 17l-5-5 5-5"/>',
    menu: '<path d="M4 6.5h16M4 12h16M4 17.5h16"/>',
    user: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5.5 20c.6-3.4 3.2-5.5 6.5-5.5s5.9 2.1 6.5 5.5"/><circle cx="12" cy="12" r="9.5"/>',
    chevron: '<path d="m6 9 6 6 6-6"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>'
  };
  // 05K.1: solid game-flavoured symbols for navigation and the Home cards, one identity per destination. These are original
  // drawings for this app (a rifle, crossed hammers, a helm...), not Bungie artwork or a third party set.
  const P = d => '<path d="' + d + '"/>';
  const F = {
    home: '<path transform="scale(.375)" d="M2 8h16l14 26L46 8h16L40 54l-8 8-8-8ZM23 8h5l4 8 4-8h5L32 28Z"/>',
    today: P('M7 2h2.4v2.5h5.2V2H17v2.5h3.5V21h-17V4.5H7zM5.5 9.5V19h13V9.5zM8 14l1.6-1.6 1.6 1.6 3.4-3.4 1.6 1.6-5 5z'),
    activity: P('M11 1h2v3.1a8 8 0 0 1 6.9 6.9H23v2h-3.1a8 8 0 0 1-6.9 6.9V23h-2v-3.1A8 8 0 0 1 4.1 13H1v-2h3.1A8 8 0 0 1 11 4.1zM12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12zm0 3.2a2.8 2.8 0 1 1 0 5.6 2.8 2.8 0 0 1 0-5.6z'),
    weapons: P('M1 9.2h3.4l1.2-1.2H14V6h2v2h6.5v1.6H23V11h-5.5v1.8h-4.2L12.2 15H10l.8-2.2H9L7.3 18H4.2l1.5-5.4H1z'),
    lookup: P('M3.2 6 7 2.5l5 4.6-2 2.1 10.8 10.6-2.3 2.4L7.9 11.5 5.8 13.6 1.5 9.3z') + P('M20.8 6 17 2.5l-5 4.6 2 2.1-2.4 2.4 2.2 2.2 2.4-2.3 2.1 2.1 4.2-4.3zM9.6 13.4l2.2 2.2-5.9 6-2.3-2.4z'),
    armor: P('M12 2c4.9 0 8.2 3.5 8.2 8.4V17l-3.4 4.4h-2.6v-6.2l3-1.7v-3.2L13 11.9V19h-2v-7.1l-4.2-1.6v3.2l3 1.7v6.2H7.2L3.8 17v-6.6C3.8 5.5 7.1 2 12 2z'),
    vault: P('M12 1.8 21 7v10l-9 5.2L3 17V7zm0 2.6L6.2 7.7 12 11l5.8-3.3zM5 9.7v6.2l6 3.5v-6.3zm14 0-6 3.4v6.3l6-3.5z'),
    character: P('M12 2.5 17.4 12H6.6zM6.4 13.2l5.2 9H1.2zM17.6 13.2l5.2 9H12.4z'),
    postmaster: P('M12 1.5 22.5 12 12 22.5 1.5 12zm0 3.4L4.9 12l7.1 7.1 7.1-7.1zM12 8.4l3.6 3.6-3.6 3.6L8.4 12z'),
    loadouts: P('M3 3h8v8H3zm2.2 2.2v3.6h3.6V5.2zM13 3h8v8h-8zm2.2 2.2v3.6h3.6V5.2zM3 13h8v8H3zm2.2 2.2v3.6h3.6v-3.6zM13 13h8v8h-8zm2.2 2.2v3.6h3.6v-3.6z'),
    optimizer: P('M4 21V11l2.2-3.4L8.4 11v10zM9.8 21V6.2L12 2l2.2 4.2V21zM15.6 21V11l2.2-3.4L20 11v10zM2.5 22h19v1.2h-19z'),
    vendors: P('M4.2 3h15.6L22 9.2a3 3 0 0 1-1.8 2.4V21H3.8v-9.4A3 3 0 0 1 2 9.2zM6.2 13v8h5.2v-8z'),
    tower: P('M11.2 1h1.6v3.6L15 8v4.5h2.2V17h2.3v3.4H22V23H2v-2.6h2.5V17h2.3v-4.5H9V8l2.2-3.4zm-.4 9.5v10h2.4v-10z'),
    shaders: P('M3 3h18v18H3zm2.2 2.2v11.3L16.5 5.2zM18.8 7.5 7.5 18.8h11.3z'),
    settings: P('m10.3 2h3.4l.5 2.7 1.8.7 2.3-1.5 2.4 2.4-1.5 2.3.8 1.8 2.6.5v3.4l-2.6.5-.8 1.8 1.5 2.3-2.4 2.4-2.3-1.5-1.8.8-.5 2.6h-3.4l-.5-2.6-1.8-.8-2.3 1.5-2.4-2.4 1.5-2.3-.7-1.8L1.4 14v-3.4L4 10.1l.7-1.8-1.5-2.3 2.4-2.4 2.3 1.5 1.9-.7zM12 8.3a3.8 3.8 0 1 0 0 7.6 3.8 3.8 0 0 0 0-7.6z'),
    god: P('M6 2h12v2h4v3a5 5 0 0 1-4.6 5A6 6 0 0 1 13 15.9V18h3v4H8v-4h3v-2.1A6 6 0 0 1 6.6 12 5 5 0 0 1 2 7V4h4zM4 6v1a3 3 0 0 0 2 2.8V6zm14 0v3.8A3 3 0 0 0 20 7V6z'),
    review: P('M3 3h18v18H3zm2.2 2.2v13.6h13.6V5.2zM7 12l1.7-1.7 2.3 2.3 4.3-4.3L17 10l-6 6z'),
    trash: P('M9 2h6l1 2h5v2.4H3V4h5zM5 8h14l-1.2 14H6.2zm4 3v8h2v-8zm4 0v8h2v-8z'),
    titan: P('M12 1.8 21 6v7c0 4.6-3.8 7.7-9 9.2C6.8 20.700 3 17.600 3 13V6zm0 4.4L6.8 8.700v4.100L12 9.600l5.200 3.200V8.700z'),
    hunter: P('M12 2l6.500 9.200L12 8.600l-6.500 2.600zM12 11l9 10-9-4.4L3 21z'),
    warlock: P('M12 3.500 15 10l-3 3.500L9 10zM1.500 6 9 12.500V20l-3.500-6.500zM22.500 6 15 12.500V20l3.500-6.500z'),
    clock: P('M12 1.5a10.5 10.5 0 1 1 0 21 10.5 10.5 0 0 1 0-21zm0 2.4a8.1 8.1 0 1 0 0 16.2 8.1 8.1 0 0 0 0-16.2zm-1.2 2.6h2.4v5l3.7 2.2-1.2 2-4.9-2.9z'),
    lost: P('M12 1.5 21.5 7v10L12 22.5 2.5 17V7zm0 2.8L5 8.4v7.2l7 4.1 7-4.1V8.4zM12 7l4.4 8.6h-2.7L12 12.1l-1.7 3.5H7.6z'),
    alert: P('M12 2.5 23 21.5H1zm-1.2 6.8v6h2.4v-6zm0 7.6v2.4h2.4v-2.4z')
  };
  const icon = (k, cls) => F[k]
    ? '<svg class="' + (cls || 'sn-ic') + '" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" focusable="false" fill="currentColor" fill-rule="evenodd">' + F[k] + '</svg>'
    : '<svg class="' + (cls || 'sn-ic') + '" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' + I[k] + '</svg>';
  window.d2icon = icon;

  // Navigation hierarchy. act = runs a control that already exists on the page instead of navigating.
  const NAV = [
    { g: 'Overview', items: [
      { k: 'home', t: 'Home', href: 'index.html' + q + '#home', page: 'index.html', hash: '#home' },
      { k: 'today', t: 'Today', href: 'today.html' + q, page: 'today.html' },
      { k: 'activity', t: 'Activity stream', act: 'btnStream' } ] },
    { g: 'Gear & Inventory', items: [
      { k: 'weapons', t: 'My Weapons', href: 'index.html' + q + '#weapons', page: 'index.html', hash: '#weapons' },
      { k: 'lookup', t: 'Weapon Lookup', href: 'index.html' + q + '#lookup', page: 'index.html', hash: '#lookup' },
      { k: 'armor', t: 'Armor triage', href: 'armor.html' + q, page: 'armor.html' },
      { k: 'vault', t: 'Vault', href: 'vault.html' + q, page: 'vault.html' },
      { k: 'character', t: 'Characters', href: 'character.html' + q, page: 'character.html' },
      { k: 'postmaster', t: 'Postmaster', act: 'btnPM', auth: true } ] },
    // Task 05A: native builds; Task 05D: the Armor Optimizer page
    { g: 'Build Crafting', items: [
      { k: 'loadouts', t: 'Loadouts', href: 'loadouts.html' + q + '#loadouts', page: 'loadouts.html', hash: '#loadouts' },
      { k: 'optimizer', t: 'Armor Optimizer', href: 'loadouts.html' + q + '#optimizer', page: 'loadouts.html', hash: '#optimizer' } ] },
    { g: 'Destiny Resources', items: [
      { k: 'vendors', t: 'Vendors & Xûr', href: 'vendors.html' + q, page: 'vendors.html' },
      { k: 'tower', t: 'Tower', href: 'tower.html' + q, page: 'tower.html' },
      { k: 'shaders', t: 'Shaders', href: 'shaders.html' + q, page: 'shaders.html' },
      { k: 'ext', t: 'D2ArmorPicker', href: 'https://d2armorpicker.com/', ext: true },
      { k: 'ext', t: "Rotations: Kyber's Corner", href: 'https://kyberscorner.com/destiny2/lost-sectors/', ext: true },
      { k: 'ext', t: 'Rotations: TodayInDestiny', href: 'https://www.todayindestiny.com/', ext: true } ] },
    { g: 'Account & Tools', items: [
      { k: 'migrate', t: 'Import & migration', href: 'migrate.html' + q, page: 'migrate.html' },
      { k: 'dim', t: 'DIM export', href: 'index.html' + q + '#dim', page: 'index.html', hash: '#dim' },
      { k: 'settings', t: 'Settings', href: 'index.html' + q + '#settings', page: 'index.html', hash: '#settings', settings: true },
      { k: 'signin', t: 'Sign in with Bungie', act: 'btnAuth', id: 'snAuth' } ] }
  ];
  const file = () => (location.pathname.split('/').pop() || 'index.html').toLowerCase();
  const isActive = it => {
    if (!it.page || it.dim || it.ext) return false;
    if (it.page !== file()) return false;
    if (it.page === 'loadouts.html') return it.hash === (location.hash === '#optimizer' ? '#optimizer' : '#loadouts');
    if (it.page !== 'index.html') return true;
    // same rules as index.html route(): no hash = Home, #lookup=<hash> = Weapon Lookup, #open=<id> = My Weapons
    const h = location.hash || '#home';
    const v = /^#lookup/.test(h) ? '#lookup' : /^#settings/.test(h) ? '#settings' : h === '#dim' ? '#dim' : (h === '#weapons' || h === '#scan' || /^#open=/.test(h)) ? '#weapons' : '#home';
    return it.hash === v;
  };
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const LEGAL = [
    '© Bungie, Inc. All rights reserved. Destiny, the Destiny Logo, Bungie and the Bungie logo are among the trademarks of Bungie, Inc.',
    'D2 Command Center is an independent, unofficial, non-commercial community companion application. It is not affiliated with, endorsed by, or sponsored by Bungie.',
    'Decorative fan-concept artwork is unofficial and does not represent actual in-game locations or official Bungie artwork.'
  ];

  // the app's emblem (the same mark Command Operations uses)
  const EMBLEM = '<svg class="sn-logo" viewBox="0 0 64 64" aria-hidden="true" focusable="false"><defs><linearGradient id="snEg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FFE9A8"/><stop offset=".55" stop-color="#E8B93E"/><stop offset="1" stop-color="#C98F1E"/></linearGradient></defs><path fill="url(#snEg)" fill-rule="evenodd" d="M2 8h16l14 26L46 8h16L40 54l-8 8-8-8ZM23 8h5l4 8 4-8h5L32 28Z"/></svg>';

  function build(){
    // symbols a page asks for by name (the Home cards), so a destination looks the same there and in the sidebar
    document.querySelectorAll('[data-d2icon]').forEach(e => { if (!e.firstChild) e.innerHTML = icon(e.dataset.d2icon, 'nicon'); });
    if (root.classList.contains('in-frame') || document.getElementById('sidenav')) return;
    const header = document.querySelector('body > header'); if (!header) return;

    // Bungie's required notice and the independence and artwork statements, on every player page. A sibling of the
    // page footer, because the pages rewrite #sitefoot after each read.
    const foot = document.getElementById('sitefoot');
    if (foot) foot.insertAdjacentHTML('afterend', '<footer class="sitelegal" id="sitelegal">' + LEGAL.map(t => '<p>' + esc(t) + '</p>').join('') + '</footer>');

    /* ---- sidebar ---- */
    const aside = document.createElement('aside');
    aside.id = 'sidenav'; aside.className = 'sidenav'; aside.setAttribute('aria-label', 'Main navigation');
    aside.innerHTML = '<div class="sn-top"><a class="sn-brand" href="index.html' + q + '#home" data-sntip="D2 Command Center">' + EMBLEM + '<span class="sn-t"><b>D2 Command Center</b><small>Guardian operations</small></span></a></div>' +
      '<nav class="sn-nav">' + NAV.map(g => '<div class="sn-group"><div class="sn-h">' + esc(g.g) + '</div>' + g.items.map(it => {
        const inner = icon(it.k) + '<span class="sn-t">' + esc(it.t) + '</span>' + (it.ext ? icon('ext', 'sn-ext') : '') + (it.k === 'activity' || it.k === 'postmaster' ? '<b class="sn-badge hidden" data-snbadge="' + it.k + '"></b>' : '');
        const attrs = ' class="sn-a" data-snk="' + it.k + '" data-sntip="' + esc(it.t) + '"' + (it.id ? ' id="' + it.id + '"' : '') + (it.auth ? ' data-snauth="1"' : '') + (it.ext ? ' aria-label="' + esc(it.t + ' (opens in a new tab)') + '" title="' + esc(it.t) + '"' : '');
        return it.act ? '<button type="button"' + attrs + ' data-snact="' + it.act + '">' + inner + '</button>'
          : '<a' + attrs + ' href="' + it.href + '"' + (it.ext ? ' target="_blank" rel="noopener"' : '') + (it.settings ? ' data-snset="1"' : '') + '>' + inner + '</a>';
      }).join('') + '</div>').join('') + '</nav>' +
      '<div class="sn-foot"><button type="button" class="sn-a sn-toggle" id="snToggle" data-sntip="Expand sidebar" aria-label="Collapse sidebar" aria-controls="sidenav">' + icon('collapse') + '<span class="sn-t">Collapse</span></button></div>';
    document.body.insertBefore(aside, document.body.firstChild);
    const scrim = document.createElement('div'); scrim.id = 'snScrim'; scrim.className = 'sn-scrim'; scrim.hidden = true;
    document.body.insertBefore(scrim, aside.nextSibling);

    /* ---- compact header: menu button, page title, account menu ---- */
    const burger = document.createElement('button');
    burger.type = 'button'; burger.id = 'snBurger'; burger.className = 'ghost sn-burger'; burger.setAttribute('aria-label', 'Open menu'); burger.setAttribute('aria-controls', 'sidenav'); burger.setAttribute('aria-expanded', 'false');
    burger.innerHTML = icon('menu');
    const title = document.createElement('div'); title.className = 'hdr-title'; title.id = 'hdrTitle';
    header.insertBefore(title, header.firstChild); header.insertBefore(burger, header.firstChild);

    // account menu: Bungie sign in / out, sign-in time, Settings
    const acct = document.createElement('div'); acct.className = 'acct'; acct.id = 'acctWrap';
    acct.innerHTML = '<button type="button" class="ghost acct-btn" id="acctBtn" aria-haspopup="menu" aria-expanded="false">' + icon('user') + '<span class="acct-lbl">Account</span>' + icon('chevron', 'acct-chev') + '</button><div class="acct-menu hidden" id="acctMenu" role="menu"><div class="acct-who" id="acctWho"></div></div>';
    header.appendChild(acct);
    const menu = acct.querySelector('#acctMenu');
    ['authStatus', 'btnAuth', 'btnSettings'].forEach(id => { const el = document.getElementById(id); if (el) menu.appendChild(el); });
    header.querySelectorAll(':scope > a.navbtn').forEach(a => { a.classList.add('acct-item'); menu.appendChild(a); });
    menu.querySelectorAll('button, a').forEach(el => el.setAttribute('role', 'menuitem'));

    // Activity button: icon plus a label that hides on small screens; the count badge (#streamCount) stays
    const sb = document.getElementById('btnStream');
    if (sb){
      for (const n of [...sb.childNodes]) if (n.nodeType === 3 && /Activity/.test(n.textContent)) n.remove();
      sb.insertAdjacentHTML('afterbegin', icon('activity', 'hb-ic') + '<span class="hb-lbl">Activity</span>');
    }
    // the switch for in-game changes: in the account menu on every page, and as one line on top of the pages with gear
    const gm = document.createElement('button'); gm.type = 'button'; gm.id = 'gcMenu'; gm.className = 'ghost gc-menu hidden'; gm.setAttribute('role', 'menuitemcheckbox');
    gm.innerHTML = '<span>In-game changes</span><b></b>'; gm.onclick = () => { document.getElementById('acctBtn').focus(); pressChanges(); };   // the focus comes back to the menu's button
    menu.insertBefore(gm, menu.querySelector('.acct-who').nextSibling);
    const page = typeof PAGE === 'string' ? PAGE : '', place = page === 'weapons' ? document.getElementById('view-scan') : ['vault', 'armor', 'character', 'loadouts'].includes(page) ? document.querySelector('main') : null;
    if (place){
      const bar = document.createElement('div'); bar.id = 'gcBar'; bar.className = 'gcbar hidden'; bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'In-game changes');
      bar.innerHTML = '<button type="button" id="gcSwitch" class="gcswitch" role="switch" aria-checked="false" aria-label="In-game changes" aria-describedby="gcText"><i aria-hidden="true"></i></button><span class="gc-t"><b id="gcState"></b> <span id="gcText"></span></span>';
      bar.querySelector('#gcSwitch').onclick = pressChanges;
      place.insertBefore(bar, place.firstChild);
    }
    // said when the state changes, wherever the change came from (the menu, another tab), not when the page opens
    const live = document.createElement('div'); live.id = 'gcLive'; live.className = 'gc-live'; live.setAttribute('role', 'status'); document.body.appendChild(live);
    if (window.D2RC_CLOUD && D2RC_CLOUD.onChange) D2RC_CLOUD.onChange(drawChanges);
    for (const n of ['d2rc:gcstate', 'd2rc:gamechanges', 'd2rc:account']) addEventListener(n, () => setTimeout(drawChanges, 0));
    addEventListener('storage', e => { if (!e.key || ['gameChanges', 'auth', 'acctOwner'].includes(e.key)) setTimeout(drawChanges, 0); });
    wire(aside, scrim, burger, acct);
    sync();

    // Issue #164: a persistent, prominent STAGING label on every player page, signed-in or not, desktop or
    // mobile. Derived only from config.js's own `staging: true` (written only by build-staging-site.ps1, which
    // passes --staging to build-site.mjs; build-production-site.ps1 has no such parameter at all) -- never a
    // URL parameter, never a runtime toggle, never anything a player could set. Placed last so it ends up the
    // first child of the header after every other `insertBefore(header.firstChild)` above has already run.
    if (window.D2RC_CONFIG && window.D2RC_CONFIG.staging === true){
      root.classList.add('is-staging');
      const badge = document.createElement('div');
      badge.className = 'staging-badge'; badge.id = 'stagingBadge'; badge.setAttribute('role', 'status'); badge.textContent = 'STAGING';
      header.insertBefore(badge, header.firstChild);
      if (!/^STAGING — /.test(document.title)) document.title = 'STAGING — ' + document.title;
    }
  }

  function sync(){
    const header = document.querySelector('body > header'), aside = document.getElementById('sidenav'); if (!aside) return; drawChanges();
    let cur = null;
    aside.querySelectorAll('a.sn-a').forEach(a => {
      const it = NAV.flatMap(g => g.items).find(x => x.k === a.dataset.snk), on = !!(it && isActive(it));
      a.classList.toggle('on', on); on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
      if (on && !cur) cur = it;
    });
    const t = document.getElementById('hdrTitle');
    if (t){ const g = cur ? NAV.find(x => x.items.includes(cur)).g : ''; t.innerHTML = cur ? '<span class="hdr-g">' + esc(g) + '</span><span class="hdr-p">' + esc(cur.t) + '</span>' : ''; }
    // mirror existing controls: sign-in label, postmaster availability, counts
    const auth = document.getElementById('btnAuth'), sa = document.getElementById('snAuth');
    if (auth && sa){ sa.querySelector('.sn-t').textContent = auth.textContent.trim() || 'Sign in'; sa.dataset.sntip = auth.textContent.trim(); }
    const who = document.getElementById('acctWho'), st = document.getElementById('authStatus');
    if (who) who.textContent = (st && st.textContent.trim()) || (auth && /sign out/i.test(auth.textContent) ? 'Signed in with Bungie' : 'Not signed in');
    const pm = document.getElementById('btnPM');
    aside.querySelectorAll('[data-snauth]').forEach(el => el.classList.toggle('hidden', !pm || pm.classList.contains('hidden')));
    const badge = (k, src) => { const b = aside.querySelector('[data-snbadge="' + k + '"]'); if (!b) return; const s = src && !src.classList.contains('hidden') ? (src.textContent.match(/\d+/) || [''])[0] : ''; b.textContent = s; b.classList.toggle('hidden', !s || s === '0'); b.classList.toggle('hot', !!(src && /pmfull|pmwarn/.test(src.className))); };
    badge('activity', document.getElementById('streamCount')); badge('postmaster', pm);
    if (header) header.classList.toggle('pm-on', !!(pm && !pm.classList.contains('hidden')));
    mini();
  }
  // collapsed when the user chose it, or when a pinned Activity panel leaves too little room (1100-1499px)
  function mini(){
    const pinned = document.body.classList.contains('streampinned') && innerWidth >= 1100 && innerWidth < 1500;
    root.classList.toggle('sn-mini', root.classList.contains('sn-collapsed') || pinned);
    const tg = document.getElementById('snToggle');
    if (tg){ const c = root.classList.contains('sn-collapsed'); tg.dataset.sntip = c ? 'Expand sidebar' : 'Collapse sidebar'; tg.setAttribute('aria-label', tg.dataset.sntip); tg.querySelector('.sn-t').textContent = c ? 'Expand' : 'Collapse'; }
  }

  const mobile = () => matchMedia('(max-width:1023px)').matches;
  function openDrawer(open){
    const aside = document.getElementById('sidenav'), scrim = document.getElementById('snScrim'), burger = document.getElementById('snBurger');
    open = !!open && mobile();
    const was = root.classList.contains('sn-open');
    root.classList.toggle('sn-open', open); scrim.hidden = !open; burger.setAttribute('aria-expanded', String(open));
    // 05J: while the drawer is open the page behind it cannot be reached (focus, screen reader, scroll)
    document.querySelectorAll('main, footer.sitefoot, footer.sitelegal').forEach(el => { if (open) el.setAttribute('inert', ''); else el.removeAttribute('inert'); });
    if (open !== was && typeof pageLock === 'function') pageLock(open);
    if (open){ const f = aside.querySelector('.sn-a.on') || aside.querySelector('.sn-a'); if (f) f.focus(); }
    else if (document.activeElement && aside.contains(document.activeElement)) burger.focus();
  }
  function wire(aside, scrim, burger, acct){
    // tooltips for the icon-only sidebar
    const tip = document.createElement('div'); tip.className = 'sn-tip'; tip.id = 'snTip'; tip.hidden = true; tip.setAttribute('role', 'tooltip'); document.body.appendChild(tip);
    const showTip = e => {
      const el = e.target.closest && e.target.closest('[data-sntip]');
      if (!el || !root.classList.contains('sn-mini') || mobile()){ tip.hidden = true; return; }
      const r = el.getBoundingClientRect(); tip.textContent = el.dataset.sntip; tip.style.left = (r.right + 10) + 'px'; tip.style.top = (r.top + r.height / 2) + 'px'; tip.hidden = false;
    };
    aside.addEventListener('mouseover', showTip); aside.addEventListener('focusin', showTip);
    aside.addEventListener('mouseleave', () => tip.hidden = true); aside.addEventListener('focusout', () => tip.hidden = true);
    burger.addEventListener('click', () => openDrawer(!root.classList.contains('sn-open')));
    scrim.addEventListener('click', () => openDrawer(false));
    document.getElementById('snToggle').addEventListener('click', () => {
      const c = !root.classList.contains('sn-collapsed'); root.classList.toggle('sn-collapsed', c); lsSet('navCollapsed', c ? '1' : '0'); mini();
    });
    aside.addEventListener('click', e => {
      const el = e.target.closest('.sn-a'); if (!el || el.id === 'snToggle') return;
      if (el.dataset.snact){ const b = document.getElementById(el.dataset.snact); if (b) b.click(); if (mobile()) openDrawer(false); return; }
      if (mobile()) openDrawer(false);
    });
    // keyboard: Esc closes drawer and menu; arrow keys move through the sidebar
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape'){ if (root.classList.contains('sn-open')) openDrawer(false); const inMenu = menu.contains(document.activeElement); closeMenu(); if (inMenu) btn.focus(); }
      if (e.key === 'Tab' && root.classList.contains('sn-open')){   // focus stays in the drawer and its burger
        const f = [burger, ...aside.querySelectorAll('.sn-a:not(.hidden)')], i = f.indexOf(document.activeElement);
        e.preventDefault(); f[(i + (e.shiftKey ? f.length - 1 : 1) + (i < 0 ? 1 : 0)) % f.length].focus();
      }
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && aside.contains(document.activeElement)){
        const list = [...aside.querySelectorAll('.sn-a:not(.hidden)')], i = list.indexOf(document.activeElement);
        if (i >= 0){ e.preventDefault(); list[(i + (e.key === 'ArrowDown' ? 1 : list.length - 1)) % list.length].focus(); }
      }
    });
    const btn = acct.querySelector('#acctBtn'), menu = acct.querySelector('#acctMenu');
    const closeMenu = () => { menu.classList.add('hidden'); btn.setAttribute('aria-expanded', 'false'); root.classList.remove('acct-open'); };
    btn.addEventListener('click', () => { const open = menu.classList.contains('hidden'); menu.classList.toggle('hidden', !open); btn.setAttribute('aria-expanded', String(open)); root.classList.toggle('acct-open', open); if (open){ sync(); const f = menu.querySelector('button:not(.hidden), a'); if (f) f.focus(); } });
    menu.addEventListener('click', e => { if (e.target.closest('button, a')) setTimeout(closeMenu, 0); });
    document.addEventListener('pointerdown', e => { if (!acct.contains(e.target)) closeMenu(); });
    addEventListener('hashchange', sync);
    addEventListener('resize', () => { mini(); if (!mobile() && root.classList.contains('sn-open')) openDrawer(false); });
    // keep labels and counts in step with the controls they mirror
    const mo = new MutationObserver(() => { clearTimeout(mo.t); mo.t = setTimeout(sync, 60); });
    ['btnAuth', 'authStatus', 'btnPM', 'streamCount'].forEach(id => { const el = document.getElementById(id); if (el) mo.observe(el, { attributes: true, childList: true, characterData: true, subtree: true }); });
    mo.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    const hdr = document.querySelector('body > header'); if (hdr) mo.observe(hdr, { childList: true });
  }


  // What the switch says (core.js changesState). The words carry the state, not the colour alone.
  const GC_SAYS = { on: ['On', 'This app can move, equip, lock and pull your gear when you ask.'], off: ['Off', 'Read only: nothing here changes your gear.'],
    untold: ['Off in this browser', 'The server could not be told yet, so another device can still be on. The app keeps trying while it is open.'],
    turning: ['Turning on', 'Waiting for the server. Until then nothing is sent.'],
    checking: ['Checking', 'Until your setting is known, nothing is sent.'], unavailable: ['Not available', 'This app can show your gear but not change it.'],
    // changes are closed (the global switch, or this deployment) and this account's own setting is still on: off stays reachable
    held: ['Not available', 'Nothing can be changed now, but your own setting is still on. Turn it off here if you do not want it to count again later.'],
    untoldClosed: ['Off in this browser', 'The server could not be told yet, so your setting can still be on there. The app keeps trying while it is open.'] };
  let gcShown = '', gcSaid = '';
  function drawChanges(){
    let st = typeof window.changesState === 'function' ? changesState() : ''; if (st === 'off' && turningOn()) st = 'turning'; else if (st === 'off' && gcUntold(acctOwnerNow()) === 2) st = 'untold';
    else if (st === 'unavailable') st = gcUntold(acctOwnerNow()) === 2 ? 'untoldClosed' : typeof window.gameConsentSaved === 'function' && gameConsentSaved() ? 'held' : st;
    gcShown = st;
    const say = GC_SAYS[st], closed = st === 'unavailable' || st === 'untoldClosed', m = document.getElementById('gcMenu'), bar = document.getElementById('gcBar'), sw = document.getElementById('gcSwitch'), live = document.getElementById('gcLive');
    if (live && say && st !== 'checking' && st !== 'turning'){ if (gcSaid && gcSaid !== st) live.textContent = gcSaid === 'held' && st === 'unavailable' ? 'Your own setting for in-game changes is now off.' : 'In-game changes: ' + say[0] + '.'; gcSaid = st; }
    if (m){ m.classList.toggle('hidden', !say); if (say){ m.lastChild.textContent = st === 'held' ? 'Still on. Turn off' : say[0]; m.setAttribute('aria-checked', String(st === 'on' || st === 'held')); m.setAttribute('aria-disabled', String(closed)); m.dataset.gc = st; } }
    if (!bar) return; bar.classList.toggle('hidden', !say); if (!say) return;
    if (bar.dataset.gc === st) return; bar.dataset.gc = st;
    const had = document.activeElement === sw;   // a switch that goes away leaves the focus at its line, not on the page's start
    sw.classList.toggle('hidden', closed); if (had && closed){ bar.tabIndex = -1; bar.focus(); }
    sw.setAttribute('aria-checked', String(st === 'on' || st === 'held')); sw.setAttribute('aria-busy', String(st === 'turning'));
    sw.setAttribute('aria-label', st === 'checking' || st === 'turning' ? 'In-game changes: ' + say[0].toLowerCase() + '. Press to keep them off' : st === 'held' ? 'Your saved setting for in-game changes' : 'In-game changes');
    document.getElementById('gcState').textContent = 'In-game changes: ' + say[0] + '.';
    document.getElementById('gcText').textContent = say[1] + (st === 'on' && window.D2RC_CLOUD && typeof PAGE === 'string' && PAGE === 'loadouts' ? ' Applying a build is not available yet.' : '');
  }
  // On turns off, off asks to turn on. While the setting is being checked or turned on a press means: keep it off
  function pressChanges(){ if (gcShown === 'on' || gcShown === 'held' || gcShown === 'checking' || gcShown === 'turning') askChanges(false); else if (gcShown === 'off' || gcShown === 'untold') askChanges(true); }
  window.drawChanges = drawChanges;

  // loading flag for skeletons: pages set state.scanning while they read from Bungie
  setInterval(() => { const s = window.state; root.classList.toggle('is-loading', !!(s && s.scanning)); }, 300);

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
  window.d2shellSync = sync;
})();
