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
    home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
    today: '<rect x="3" y="4.5" width="18" height="16.5" rx="2"/><path d="M8 2.5v4M16 2.5v4M3 10h18"/>',
    activity: '<path d="M3 12h4l3 7 4-14 3 7h4"/>',
    weapons: '<circle cx="12" cy="12" r="7.5"/><path d="M12 2v5M12 17v5M2 12h5M17 12h5"/>',
    lookup: '<circle cx="11" cy="11" r="7"/><path d="m20.5 20.5-4.5-4.5"/>',
    armor: '<path d="M12 3 4.5 6v6c0 4.4 3.2 7.8 7.5 9 4.3-1.2 7.5-4.6 7.5-9V6z"/>',
    vault: '<rect x="3" y="4" width="18" height="5" rx="1"/><path d="M5 9v10.5a.5.5 0 0 0 .5.5h13a.5.5 0 0 0 .5-.5V9M10 13h4"/>',
    character: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5"/>',
    postmaster: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3.5 7 8.5 6 8.5-6"/>',
    vendors: '<path d="M4 9 5.5 4h13L20 9M4 9h16v11H4zM9.5 20v-6h5v6"/>',
    tower: '<path d="M12 2.5 6.5 8h11zM8 8v12M16 8v12M4.5 20.5h15M10.5 12h3"/>',
    shaders: '<path d="M12 3s6.5 6.6 6.5 11a6.5 6.5 0 0 1-13 0C5.5 9.6 12 3 12 3z"/>',
    ext: '<path d="M14 4h6v6M20 4l-9 9M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>',
    dim: '<path d="M12 3v12M7 10l5 5 5-5M4 20.5h16"/>',
    migrate: '<path d="M12 15V3M7 8l5-5 5 5M4 14v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5"/>',
    settings: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
    signin: '<path d="M14 3h4a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-4M9.5 17l5-5-5-5M14.5 12H3"/>',
    collapse: '<path d="m11 17-5-5 5-5M18 17l-5-5 5-5"/>',
    menu: '<path d="M4 6.5h16M4 12h16M4 17.5h16"/>',
    user: '<circle cx="12" cy="8.5" r="3.5"/><path d="M5.5 20c.6-3.4 3.2-5.5 6.5-5.5s5.9 2.1 6.5 5.5"/><circle cx="12" cy="12" r="9.5"/>',
    chevron: '<path d="m6 9 6 6 6-6"/>',
    loadouts: '<rect x="3" y="3.5" width="7.5" height="7.5" rx="1.5"/><rect x="13.5" y="3.5" width="7.5" height="7.5" rx="1.5"/><rect x="3" y="13" width="7.5" height="7.5" rx="1.5"/><path d="M17.25 13.5v7M13.75 17h7"/>',
    optimizer: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/><circle cx="16" cy="9.5" r="2"/>',
    refresh: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7"/>'
  };
  const icon = (k, cls) => '<svg class="' + (cls || 'sn-ic') + '" viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' + I[k] + '</svg>';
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
      { k: 'ext', t: 'D2ArmorPicker', href: 'https://d2armorpicker.com/', ext: true } ] },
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

  function build(){
    if (root.classList.contains('in-frame') || document.getElementById('sidenav')) return;
    const header = document.querySelector('body > header'); if (!header) return;

    /* ---- sidebar ---- */
    const aside = document.createElement('aside');
    aside.id = 'sidenav'; aside.className = 'sidenav'; aside.setAttribute('aria-label', 'Main navigation');
    aside.innerHTML = '<div class="sn-top"><a class="sn-brand" href="index.html' + q + '#home" data-sntip="D2 Command Center"><span class="sn-logo" aria-hidden="true"></span><span class="sn-t">D2 Command Center</span></a></div>' +
      '<nav class="sn-nav">' + NAV.map(g => '<div class="sn-group"><div class="sn-h">' + esc(g.g) + '</div>' + g.items.map(it => {
        const inner = icon(it.k) + '<span class="sn-t">' + esc(it.t) + '</span>' + (it.ext ? icon('ext', 'sn-ext') : '') + (it.k === 'activity' || it.k === 'postmaster' ? '<b class="sn-badge hidden" data-snbadge="' + it.k + '"></b>' : '');
        const attrs = ' class="sn-a" data-snk="' + it.k + '" data-sntip="' + esc(it.t) + '"' + (it.id ? ' id="' + it.id + '"' : '') + (it.auth ? ' data-snauth="1"' : '');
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
    wire(aside, scrim, burger, acct);
    sync();
  }

  function sync(){
    const header = document.querySelector('body > header'), aside = document.getElementById('sidenav'); if (!aside) return;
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
    document.querySelectorAll('main, footer.sitefoot').forEach(el => { if (open) el.setAttribute('inert', ''); else el.removeAttribute('inert'); });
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
      if (e.key === 'Escape'){ if (root.classList.contains('sn-open')) openDrawer(false); closeMenu(); }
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
    const closeMenu = () => { menu.classList.add('hidden'); btn.setAttribute('aria-expanded', 'false'); };
    btn.addEventListener('click', () => { const open = menu.classList.contains('hidden'); menu.classList.toggle('hidden', !open); btn.setAttribute('aria-expanded', String(open)); if (open){ sync(); const f = menu.querySelector('button:not(.hidden), a'); if (f) f.focus(); } });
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


  // loading flag for skeletons: pages set state.scanning while they read from Bungie
  setInterval(() => { const s = window.state; root.classList.toggle('is-loading', !!(s && s.scanning)); }, 300);

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', build); else build();
  window.d2shellSync = sync;
})();
