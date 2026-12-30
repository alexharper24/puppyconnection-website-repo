/* Amber's operator screens. The same shell, list and drawer as the breeder portal, answering
   different questions: who is waiting, who is paused, what is live, what needs attention. */
(function () {
  'use strict';

  var app = document.getElementById('app');
  var state = { who: null, stats: null, route: '' };
  var PAGE = 25;

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(c) { return c == null ? '' : '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: c % 100 ? 2 : 0 }); }
  function day(iso) {
    if (!iso) return '';
    var d = new Date(iso.length === 10 ? iso + 'T12:00:00Z' : iso);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function when(iso) { return iso ? new Date(iso).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : ''; }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  function $(s, r) { return (r || document).querySelector(s); }
  function $$(s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); }
  function params() {
    var out = {}; (state.route.split('?')[1] || '').split('&').forEach(function (kv) {
      if (!kv) return; var i = kv.indexOf('='); out[decodeURIComponent(kv.slice(0, i))] = decodeURIComponent(kv.slice(i + 1).replace(/\+/g, ' '));
    });
    return out;
  }
  function norm(s) { return String(s || '').toLowerCase(); }

  function api(method, path, body) {
    return window.pcSaveAsking(function (names) { return apiSend(method, path, names.length ? Object.assign({}, body, { confirm: names }) : body); });
  }
  function apiSend(method, path, body) {
    var opts = { method: method, credentials: 'same-origin', headers: {} };
    if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers['content-type'] = 'application/json'; }
    return fetch(path, opts).then(function (res) {
      return res.text().then(function (t) {
        var data = null; try { data = t ? JSON.parse(t) : null; } catch (e) { data = { error: t }; }
        if (!res.ok) { var err = new Error((data && data.error) || 'Something went wrong.'); err.status = res.status; err.data = data; throw err; }
        return data;
      });
    });
  }
  function toast(msg) {
    var t = document.createElement('div'); t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
    document.body.appendChild(t); setTimeout(function () { t.remove(); }, 3200);
  }
  function showError(el, err) {
    var box = $('.error', el);
    if (!box) { box = document.createElement('p'); box.className = 'error'; box.setAttribute('role', 'alert'); el.appendChild(box); }
    box.textContent = err.message;
  }

  var lastFocus = null;
  /* Alex, 2026-10-27, after Teapup's editor: a record opens wide, about two thirds of a laptop
     window, in two columns, so less of it needs scrolling. SPLIT marks where the right column
     starts, and WIDE widens a drawer without columns. Under 1,200px wide the drawer keeps its
     narrow width and the columns stack. */
  var SPLIT = '<i data-split hidden></i>', WIDE = '<i data-wide hidden></i>';
  /* Alex, 2026-10-31. One boxed part of a panel: its heading with anything that belongs beside it
     (a status, a count), the body, and its actions in a row on the right. */
  function sec(title, body, opts) {
    opts = opts || {};
    return '<section class="dsec"' + (opts.id ? ' id="' + opts.id + '"' : '') + '><div class="dsec-head"><h3>' + esc(title) + '</h3>' + (opts.side || '') + '</div>' +
      body + (opts.foot ? '<div class="dsec-foot">' + opts.foot + '</div>' : '') + '</section>';
  }
  function splitColumns(body) {
    var mark = $('[data-split]', body);
    if (!mark || mark.parentNode !== body) return;
    var cols = document.createElement('div'); cols.className = 'd-cols';
    var main = document.createElement('div'); main.className = 'd-main';
    var side = document.createElement('div'); side.className = 'd-side';
    var into = main;
    Array.prototype.slice.call(body.childNodes).forEach(function (n) {
      if (n === mark) { into = side; body.removeChild(n); return; }
      into.appendChild(n);
    });
    cols.appendChild(main); cols.appendChild(side); body.appendChild(cols);
  }
  /* Alex, 2026-12-06, from the breeder screen Amber approved. The same panels and menus as the
     portal's puppy editor: each part of a record sits in a panel with its heading on a tinted band
     and its actions at the band's right, and the less used actions sit behind a button with three
     dots. The items keep their own data attributes, so the handlers that find them still do. */
  function pn(title, body, right, cls, id) {
    return '<section class="pn' + (cls ? ' ' + cls : '') + '"' + (id ? ' id="' + id + '"' : '') + '><div class="pn-hd"><h3>' + title + '</h3>' + (right || '') + '</div>' +
      '<div class="pn-bd">' + body + '</div></section>';
  }
  /* A panel that folds to its heading (Alex, 2026-12-24, to fit the breeder screen on one page). What was opened
     or closed by hand stays that way when the drawer redraws, by the kennel and the panel's key. */
  var folds = {};
  function foldPn(key, title, body, right, open) {
    if (folds[key] !== undefined) open = folds[key];
    return '<details class="pn" data-fold="' + esc(key) + '"' + (open ? ' open' : '') + '><summary class="pn-hd"><h3>' + title + '</h3>' + (right || '') + PN_SP +
      '<span class="mr-tg" aria-hidden="true"></span></summary><div class="pn-bd">' + body + '</div></details>';
  }
  function wireFolds(root) {
    $$('[data-fold] > summary', root).forEach(function (h) { h.addEventListener('click', function () { folds[h.parentNode.dataset.fold] = !h.parentNode.open; }); });
  }
  function pnCount(n) { return '<span class="pn-n">' + n + '</span>'; }
  var PN_SP = '<span class="pn-sp"></span>';
  function dotsMenu(label, items, cls) {
    return '<span class="dm"><button type="button" class="dots' + (cls ? ' ' + cls : '') + '" data-dm aria-haspopup="menu" aria-expanded="false" aria-label="' + esc(label) + '">&#8943;</button>' +
      '<span class="dm-menu" role="menu" hidden>' + items + '</span></span>';
  }
  function closeMenus(except) {
    $$('.dm-menu:not([hidden])').forEach(function (m) {
      if (m === except) return;
      m.hidden = true;
      var b = m.parentNode.querySelector('[data-dm]'); if (b) b.setAttribute('aria-expanded', 'false');
    });
  }
  document.addEventListener('click', function (e) {
    var t = e.target.closest ? e.target : null;
    if (!t) return;
    var dm = t.closest('[data-dm]');
    if (dm) {
      var m = dm.parentNode.querySelector('.dm-menu'), open = m.hidden;
      closeMenus(m);
      m.hidden = !open; dm.setAttribute('aria-expanded', String(open));
      if (open) { var first = m.querySelector('button:not([disabled]), a, label'); if (first && first.focus) first.focus(); }
      return;
    }
    // A menu item has already run its own handler by the time the click reaches here.
    closeMenus(null);
  });
  // A photo picker in a menu is a label, so Enter and Space open it as a click does.
  document.addEventListener('keydown', function (e) {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('.dm-menu label')) { e.preventDefault(); e.target.click(); }
  });
  // Escape closes an open menu first, and the drawer only when no menu is open.
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    var open = $('.dm-menu:not([hidden])');
    if (!open) return;
    e.stopImmediatePropagation();
    var b = open.parentNode.querySelector('[data-dm]');
    closeMenus(null);
    if (b) b.focus();
  }, true);
  /* Alex, 2026-12-11, from Hope. A drawer opened from inside another (a puppy's photos from the
     breeder) is given opts.from, a function that opens the drawer under it again with fresh data.
     Save, Back, Close and Escape then go back one level with drawerBack(), to the drawer under it at
     the place it was scrolled to, or to the page when it was opened from the page. A drawer that
     redraws itself (a photo added) stays on the same level. */
  var drawerStack = [], drawerReturn = null;
  function openDrawer(title, html, ready, opts) {
    opts = opts || {};
    // Alex, 2026-10-31. A panel that redraws itself after a change (a photo moved, a note added)
    // keeps its scroll place, skips the slide-in and leaves the focus alone, so nothing jumps.
    var old = $('#drawer'), again = !!old && old.getAttribute('aria-label') === title;
    var keepTop = again ? $('.drawer-body', old).scrollTop : 0, keepFocus = lastFocus;
    var back = drawerReturn && Date.now() - drawerReturn.at < 20000 ? drawerReturn : null;
    drawerReturn = null;
    if (back) { again = true; keepTop = back.top; keepFocus = back.focus; }
    else if (opts.from && old && !again) drawerStack.push({ reopen: opts.from, top: $('.drawer-body', old).scrollTop, focus: lastFocus });
    else if (!old) drawerStack = [];
    if (again) lastFocus = null;
    removeDrawer(); lastFocus = again ? keepFocus : document.activeElement;
    var s = document.createElement('div'); s.className = 'scrim'; s.id = 'scrim';
    var d = document.createElement('aside'); d.className = 'drawer' + (opts.cls ? ' ' + opts.cls : ''); d.id = 'drawer';
    d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-label', title);
    d.innerHTML = (opts.head ? '<div class="drawer-head dh">' + opts.head + '</div>' : '<div class="drawer-head"><h2>' + esc(title) + '</h2><button class="btn btn-quiet" data-close>Close</button></div>') + '<div class="drawer-body">' + html + '</div>';
    if (html.indexOf(SPLIT) >= 0 || html.indexOf(WIDE) >= 0) { d.classList.add('wide'); splitColumns($('.drawer-body', d)); }
    document.body.appendChild(s); document.body.appendChild(d);
    s.addEventListener('click', function () { drawerBack(); }); $$('[data-close]', d).forEach(function (c) { c.addEventListener('click', function () { drawerBack(); }); });
    if (again) { d.classList.add('no-anim'); $('.drawer-body', d).scrollTop = keepTop; }
    else { var f = $('button:not([data-close]), input, textarea, select', d); if (f) f.focus(); }
    if (ready) ready(d);
    if (again) $('.drawer-body', d).scrollTop = keepTop;
  }
  function removeDrawer() {
    var d = $('#drawer'), s = $('#scrim'); if (d) d.remove(); if (s) s.remove();
    if (lastFocus && lastFocus.focus && document.body.contains(lastFocus)) lastFocus.focus();
  }
  /* Closes every drawer, as moving to another screen does. */
  function closeDrawer() { drawerStack = []; drawerReturn = null; removeDrawer(); }
  /* One level back: the drawer underneath, opened again with fresh data, or the page. Fallback opens
     instead when nothing is underneath, such as the breeder behind Back to the breeder. */
  function drawerBack(fallback) {
    var e = drawerStack.pop();
    if (!e) return fallback ? fallback() : closeDrawer();
    drawerReturn = { at: Date.now(), top: e.top, focus: e.focus };
    try { Promise.resolve(e.reopen()).catch(function () { closeDrawer(); }); } catch (err) { closeDrawer(); }
  }
  function backToBreeder(data) { var id = data.breeder.id; return { from: function () { breederDrawer(id); }, back: function () { drawerBack(function () { breederDrawer(id); }); } }; }
  // A dialog over the drawer (Tap the face, a confirmation) takes its own Escape.
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('dialog[open]') && $('#drawer')) drawerBack(); });
  // Below 860px the menu folds behind a Menu button (Alex, 2026-10-19). The rail is redrawn on every screen, so it closes on its own.
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('.menu-btn'); if (!b) return;
    b.setAttribute('aria-expanded', String(b.closest('.rail').classList.toggle('open')));
  });
  // Workplan A3. Remove video, in the puppy editor.
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-remove-video]');
    if (!b || !pcConfirm(b, 'Remove this video from the puppy?', { yes: 'Remove', danger: true })) return;
    b.disabled = true;
    api('DELETE', '/api/videos/' + b.dataset.removeVideo).then(function () { b.parentNode.textContent = 'Video removed.'; toast('Video removed'); })
      .catch(function (err) { b.disabled = false; toast(err.message); });
  });

  var STATUS = {
    pending: '<span class="pill pill-warn">Pending</span>', approved: '<span class="pill pill-ok">Approved</span>',
    suspended: '<span class="pill pill-alert">Suspended</span>', declined: '<span class="pill">Declined</span>',
  };
  function breederPill(b) {
    if (b.status === 'pending') return b.profile_submitted_at ? '<span class="pill pill-gold">Waiting for you</span>' : '<span class="pill">Signing up</span>';
    return STATUS[b.status] || esc(b.status);
  }

  // ------------------------------------------------------------ shell
  function shell(inner, narrow) {
    var s = state.stats || {};
    var route = state.route.split('?')[0].split('/')[0];
    var groups = [
      ['Today', [['', 'Overview'], ['checklist', 'Launch checklist', state.checklistMine || null], ['approvals', 'Approvals', s.queue], ['reported', 'Reported listings', s.open_reports || null], ['photo-review', 'Photo review', s.photo_review || null]]],
      ['Directory', [['breeders', 'Breeders', s.approved], ['breeder-reports', 'Breeder reports'], ['listings', 'Listings', s.public_puppies], ['breeds', 'Breeds']]],
      ['Money', [['payments', 'Payments', s.needs_review || null], ['plans', 'Plans', s.plan_failed || null], ['reports', 'Reports']]],
      ['People', [['list', 'Mailing list'], ['people', 'Sign-ins']]],
      ['Site', [['publish', 'Publish', s.unpublished_changes || null], ['terms', 'Terms'], ['email', 'Email log'], ['settings', 'Settings'], ['activity', 'Activity']]],
    ];
    // Staff see only what they can use (admin/worker.js STAFF_ALLOWED). The server enforces it.
    if (state.who.role !== 'owner') {
      var STAFF = { '': 1, reported: 1, 'photo-review': 1, breeders: 1, 'breeder-reports': 1, listings: 1, list: 1, publish: 1, activity: 1 };
      groups = groups.map(function (g) { return [g[0], g[1].filter(function (n) { return STAFF[n[0]]; })]; }).filter(function (g) { return g[1].length; });
    }
    var waiting = s.unpublished_changes || 0;
    var here = ''; groups.forEach(function (g) { g[1].forEach(function (n) { if (n[0] === route) here = n[1]; }); });
    var q = route === 'search' ? params().q || '' : '';
    app.innerHTML = '<div class="app"><aside class="rail" aria-label="Main menu">' +
      '<div class="rail-head"><a href="#/" aria-label="Puppy Connection operator, overview"><img src="/logo-white.webp?v=1" alt="Puppy Connection" width="420" height="203"></a><span class="role">Operator</span>' + '<button class="menu-btn" type="button" aria-expanded="false" aria-controls="nav"><span class="menu-ico" aria-hidden="true"></span>Menu</button>' + '</div>' +
      // Alex, 2026-11-11. On a phone the menu is one column of sections that start closed, and the
      // section holding this screen opens by itself (pcNavSections in navmenu.js).
      '<nav class="nav" id="nav">' + pcNavSections(groups.map(function (g, i) {
        var items = g[1].map(function (n) { return { href: '#/' + n[0], label: n[1], on: route === n[0], tally: n[2] || null, aria: n[2] ? n[1] + ', ' + n[2] : '' }; });
        // The mailbox follows EMAIL_MODE alone (plan P7.3), so staging keeps it until real email is on.
        if (i === groups.length - 1 && state.who.email_mode === 'log') items.push({ href: '/dev/mail', label: 'Mailbox', attrs: ' target="_blank" rel="noopener"' });
        return [g[0], items];
      })) +
      // On a phone Visit site moves from the top bar to the foot of the menu.
      (state.who.site ? '<div class="nav-foot"><a href="' + esc(state.who.site) + '/">Visit site</a></div>' : '') + '</nav>' +
      '<a class="rail-foot" href="#/publish"><span class="dot' + (waiting ? ' wait' : '') + '"></span><div><b>' + (waiting ? 'Changes waiting' : 'Site up to date') + '</b><span>' +
        (waiting ? plural(waiting, 'change') + ' not on the site yet' : 'Nothing waiting to publish') + '</span></div></a></aside>' +
      '<div class="main"><header class="topbar"><form class="finder" id="finder" role="search"><label class="sr" for="find">Search breeders and puppies</label>' +
        '<input id="find" name="q" type="search" placeholder="Search breeders, puppies, emails" value="' + esc(q) + '"></form>' +
        '<div class="who"><span class="name">' + esc(state.who.name) + '</span>' +
        // Workplan A11. A quiet way back to the public site, in the same tab.
        (state.who.site ? '<a class="btn btn-sm btn-quiet" href="' + esc(state.who.site) + '/">Visit site</a>' : '') + '</div></header>' +
      '<main class="work" id="content"><div class="view' + (narrow ? ' view-narrow' : '') + '">' +
      (!state.who.notices ? '' : state.who.dev ? '<p class="notice notice-sim">Local simulation. You are signed in as ' + esc(state.who.email) + ' through DEV_IDENTITY, which stands in for Cloudflare Access. Every test email is in the <a href="/dev/mail" target="_blank" rel="noopener">test mailbox</a>, and payments are ' + esc(state.who.payments_mode) + '.</p>'
        : state.who.email_mode === 'log' ? '<p class="notice notice-sim">This is the test copy. Every email lands in the <a href="/dev/mail" target="_blank" rel="noopener">test mailbox</a> instead of being sent, and payments are ' + esc(state.who.payments_mode) + '.</p>' : '') +
      inner + '</div></main></div></div>';
    $('#finder').addEventListener('submit', function (e) {
      e.preventDefault();
      var v = $('#find').value.trim(); if (v) location.hash = '#/search?q=' + encodeURIComponent(v);
    });
  }
  function head(title, lede, actions) {
    return '<div class="page-head"><div><h1>' + esc(title) + '</h1>' + (lede ? '<p class="lede">' + lede + '</p>' : '') + '</div>' +
      (actions ? '<div class="head-actions">' + actions + '</div>' : '') + '</div>';
  }
  function empty(title, text, action) {
    return '<div class="empty"><b>' + esc(title) + '</b>' + (text ? '<span>' + esc(text) + '</span>' : '') + (action || '') + '</div>';
  }

  /* One list for every table: a toolbar, the rows for the current page, and a pager. Typing
     redraws only the rows, so the search box keeps focus. */
  /* A sortable column heading. cfg.sorts[key] gives the value a row sorts by; numbers sort as
     numbers, text alphabetically, and an empty value always goes last. */
  function sh(key, label, cls) {
    return '<th' + (cls ? ' class="' + cls + '"' : '') + ' data-sort="' + key + '" aria-sort="none"><button type="button" class="sort">' + esc(label) + '</button></th>';
  }
  function compare(a, b) {
    var ea = a == null || a === '', eb = b == null || b === '';
    if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1;
    if (typeof a === 'number' && typeof b === 'number') return a - b;
    return String(a).localeCompare(String(b), 'en-US', { numeric: true, sensitivity: 'base' });
  }

  function list(root, cfg) {
    var page = 0, sort = cfg.sort ? { key: cfg.sort[0], dir: cfg.sort[1] || 1 } : null;
    var box = $('[data-rows]', root), pager = $('[data-pager]', root), count = $('[data-count]', root), find = $('[data-find]', root), pick = $('[data-pick]', root);
    function rows() {
      var q = find ? norm(find.value).trim() : '', p = pick ? pick.value : '';
      var out = cfg.rows.filter(function (r) { return (!q || norm(cfg.text(r)).indexOf(q) >= 0) && (!p || cfg.pick(r) === p); });
      if (sort && cfg.sorts && cfg.sorts[sort.key]) {
        var get = cfg.sorts[sort.key];
        out = out.map(function (r, i) { return [r, i]; }).sort(function (x, y) {
          var va = get(x[0]), vb = get(y[0]), ea = va == null || va === '', eb = vb == null || vb === '';
          if (ea || eb) return ea === eb ? x[1] - y[1] : ea ? 1 : -1;   // empty values stay last either way
          return sort.dir * compare(va, vb) || x[1] - y[1];
        }).map(function (x) { return x[0]; });
      }
      return out;
    }
    function draw() {
      var all = rows(), pages = Math.max(1, Math.ceil(all.length / PAGE));
      if (page >= pages) page = pages - 1;
      var shown = all.slice(page * PAGE, page * PAGE + PAGE);
      box.innerHTML = shown.length ? '<div class="table-wrap"><table class="list"><thead><tr>' + cfg.head + '</tr></thead><tbody>' + shown.map(function (r) { var h = cfg.row(r); return cfg.mrow ? h.replace(/<\/tr>$/, mcell(cfg.mrow(r))) : h; }).join('') + '</tbody></table></div>'
        : empty(cfg.rows.length ? 'Nothing matches' : cfg.emptyTitle, cfg.rows.length ? 'Try a different search or filter.' : cfg.emptyText);
      $$('th[data-sort]', box).forEach(function (th) {
        var k = th.dataset.sort;
        if (sort && sort.key === k) th.setAttribute('aria-sort', sort.dir > 0 ? 'ascending' : 'descending');
        $('.sort', th).addEventListener('click', function () {
          sort = sort && sort.key === k ? { key: k, dir: -sort.dir } : { key: k, dir: (cfg.sortFirst && cfg.sortFirst[k]) || 1 };
          page = 0; draw();
          var again = $('th[data-sort="' + k + '"] .sort', box); if (again) again.focus();
        });
      });
      if (count) count.textContent = all.length ? (page * PAGE + 1) + ' to ' + (page * PAGE + shown.length) + ' of ' + all.length : '0 shown';
      pager.innerHTML = pages > 1 ? '<button class="btn btn-sm" data-prev' + (page ? '' : ' disabled') + '>Previous</button><span class="muted">Page ' + (page + 1) + ' of ' + pages + '</span>' +
        '<button class="btn btn-sm" data-next' + (page < pages - 1 ? '' : ' disabled') + '>Next</button>' : '';
      pager.hidden = pages < 2;
      var pv = $('[data-prev]', pager), nx = $('[data-next]', pager);
      if (pv) pv.addEventListener('click', function () { page -= 1; draw(); root.scrollIntoView({ block: 'start' }); });
      if (nx) nx.addEventListener('click', function () { page += 1; draw(); root.scrollIntoView({ block: 'start' }); });
      if (cfg.wire) cfg.wire(box);
    }
    if (find) find.addEventListener('input', function () { page = 0; draw(); });
    if (pick) pick.addEventListener('change', function () { page = 0; draw(); });
    // Alex, 2026-10-31. A long filter list, such as All breeds, takes a typed search (combo.js).
    if (pick && pick.hasAttribute('data-search') && window.PCPicker) window.PCPicker.select(pick, { none: 'Nothing matches that' });
    draw();
  }
  function listPanel(opts) {
    return '<section class="panel" id="' + opts.id + '"><div class="toolbar">' +
      (opts.find ? '<label class="sr" for="' + opts.id + '-find">' + esc(opts.find) + '</label><input id="' + opts.id + '-find" type="search" data-find placeholder="' + esc(opts.find) + '" value="' + esc(opts.q || '') + '">' : '') +
      (opts.pick ? '<label class="sr" for="' + opts.id + '-pick">' + esc(opts.pick[0]) + '</label><select id="' + opts.id + '-pick" data-pick' + (opts.pickSearch ? ' data-search' : '') + '><option value="">' + esc(opts.pick[0]) + '</option>' +
        opts.pick[1].map(function (o) { return '<option>' + esc(o) + '</option>'; }).join('') + '</select>' : '') +
      (opts.tabs || '') + '<span class="count" data-count></span></div><div data-rows></div><div class="pager" data-pager hidden></div></section>';
  }
  // Alex, 2026-11-12 (app/docs/batch-2026-11-12-mobile-rows.md). One phone row for every list, the same in
  // the portal: the photo at the height of the lines beside it, the name with the price and state at its
  // right, a second line, and the actions on one line. o.name, o.side, o.sub and o.acts are HTML already
  // escaped. o.photo is { src, w, h, fx, fy }, null for No photo, or left out for a row with no photo.
  function mrow(o) {
    var t = o.square ? 1 : 0.8, ph = '';
    if (o.photo !== undefined) {
      var pos = o.photo && window.pcCropPos ? window.pcCropPos(o.photo.w, o.photo.h, o.photo.fx, o.photo.fy, t) : '';
      ph = '<span class="mrow-ph' + (o.square ? ' ph-sq' : '') + (o.contain ? ' ph-logo' : '') + '">' + (o.photo && o.photo.src ? '<img src="' + esc(o.photo.src) + '" alt="" loading="lazy"' + (pos ? ' style="object-position:' + pos + '"' : '') + '>'
        : '<span class="mrow-none">No photo</span>') + '</span>';
    }
    return '<div class="mrow' + (o.acts ? '' : ' no-acts') + (o.photo === undefined ? ' no-ph' : '') + (o.square ? ' is-sq' : '') + '">' + ph +
      '<div class="mrow-1"><span class="mrow-name">' + o.name + '</span>' + (o.side ? '<span class="mrow-side">' + o.side + '</span>' : '') + '</div>' +
      '<div class="mrow-2"' + (o.title ? ' title="' + esc(o.title) + '"' : '') + '>' + (o.sub || '') + '</div>' + (o.acts ? '<div class="mrow-3">' + o.acts + '</div>' : '') + '</div>';
  }
  function mcell(row) { return '<td class="mcell">' + row + '</td></tr>'; }
  function seg(base, current, tabs, label) {
    return '<div class="seg" role="group" aria-label="' + esc(label) + '">' + tabs.map(function (t) {
      return '<a href="#/' + base + (t[0] ? '?' + t[0] : '') + '"' + (current === t[0] ? ' class="on" aria-current="true"' : '') + '>' + esc(t[1]) + '</a>';
    }).join('') + '</div>';
  }
  function wireRows(root, onOpen) {
    $$('[data-open]', root).forEach(function (tr) {
      tr.addEventListener('click', function (e) { if (!e.target.closest('button, a')) onOpen(tr.dataset.open); });
      tr.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target === tr) onOpen(tr.dataset.open); });
    });
  }

  function refreshStats() { return api('GET', '/api/stats').then(function (s) { state.stats = s; return s; }); }

  // ------------------------------------------------------------ overview
  /* Plan P3.9. Everything that needs an operator, from /api/attention: approvals, payments to
     review, disputes, a failed publish or job, close requests, and public contact details
     that changed in the last week. */
  var JOB_NAMES = { expiry: 'Listing expiry', housekeeping: 'Housekeeping', backup: 'Backup', reconcile: 'Checkout check', links: 'Breeder link check', campaigns: 'Mailing list sending', videos: 'Video check', photos: 'Photo check', inactivity: 'Inactivity schedule', retention: 'Retention' };
  /* The overview Alex approved on 2026-12-21: what is waiting, the week's traffic and contacts,
     who needs a nudge, and for owners the last 30 days of growth and money. Each kind of waiting
     item is one line, so four contact changes on one day stay one line. Figures come from
     /api/overview, which leaves the owner block out for staff. */
  function waitingItems(a) {
    var li = function (text, href, btn, sub) {
      return '<li><span>' + text + (sub ? '<span class="att-sub">' + sub + '</span>' : '') + '</span><a class="btn btn-sm" href="' + href + '">' + btn + '</a></li>';
    };
    /* A kind spread over several breeders opens to one line per breeder, and a kind from one
       breeder goes straight to that breeder. */
    var group = function (text, rows, btn) {
      var names = rows.map(function (x) { return x.name; }).filter(function (n, i, all) { return all.indexOf(n) === i; });
      var ids = rows.map(function (x) { return x.breeder_id; }).filter(function (n, i, all) { return n && all.indexOf(n) === i; });
      var sub = names.length === 1 ? (rows.length > 1 ? 'All ' : '') + esc(names[0]) : names.length + ' breeders';
      if (ids.length === 1) return li(text, '#/breeders/' + encodeURIComponent(ids[0]), btn, sub);
      return '<li class="ov-group"><details><summary><span>' + text + '<span class="att-sub">' + sub + '</span></span><span class="btn btn-sm">' + btn + '</span></summary>' +
        '<ul class="attention">' + rows.map(function (x) {
          return li(esc(x.name), '#/breeders/' + encodeURIComponent(x.breeder_id), 'Open', x.detail);
        }).join('') + '</ul></details></li>';
    };
    var out = [];
    if (a.queue) out.push(li('<b>' + plural(a.queue, 'breeder') + '</b> waiting for your approval', '#/approvals', 'Review'));
    var cc = a.contact_changes || [];
    if (cc.length) out.push(group('<b>' + plural(cc.length, 'breeder') + '</b> changed their contact details this week', cc.map(function (c) {
      return { name: c.business_name, breeder_id: c.breeder_id, detail: esc(c.fields.join(', ')) + (c.by.indexOf('operator') >= 0 ? ', by an operator' : ', by the breeder') + ', ' + esc(when(c.at)) };
    }), 'Review'));
    /* Breeder links from the daily link check. A family clicking one never reaches the puppy. */
    var bl = a.broken_links || [];
    var linkRow = function (l) {
      return { name: l.business_name || 'A breeder', breeder_id: l.breeder_id,
        detail: (l.puppy ? esc(l.puppy) + ', ' : 'Website, ') + esc(l.url) + (l.failing_since ? ', since ' + esc(when(l.failing_since)) : '') };
    };
    var failing = bl.filter(function (l) { return l.verdict !== 'home'; }), home = bl.filter(function (l) { return l.verdict === 'home'; });
    if (failing.length) out.push(group('<b>' + plural(failing.length, 'breeder link') + '</b> ' + (failing.length === 1 ? 'is' : 'are') + ' not working', failing.map(linkRow), 'Open'));
    if (home.length) out.push(group('<b>' + plural(home.length, 'breeder link') + '</b> now ' + (home.length === 1 ? 'lands' : 'land') + ' on the breeder\'s home page', home.map(linkRow), 'Open'));
    if (a.open_reports) out.push(li('<b>' + plural(a.open_reports, 'listing report') + '</b> from families to read', '#/reported', 'Open'));
    if (a.photo_review) out.push(li('<b>' + plural(a.photo_review, 'photo') + '</b> held by the photo check for you to look at', '#/photo-review', 'Review'));
    /* From the checks in lib/checks.js (Alex, 2026-12-30): a photo added although another puppy has it, and a puppy
       whose status here is not what the kennel's own website editor says. */
    var sp = a.shared_photos || [], AVAIL = { available: 'available', pending: 'reserved', placed: 'adopted' };
    sp.forEach(function (x) {
      out.push('<li><span><b>' + esc(x.puppy) + '</b> and <b>' + esc(x.other) + '</b> show the same ' + (x.photos === 1 ? 'photo' : x.photos + ' photos') +
        '<span class="att-sub">' + esc(x.business_name || '') + '</span></span><span class="btn-row"><a class="btn btn-sm" href="#/breeders/' + encodeURIComponent(x.breeder_id) + '">Open</a>' +
        '<button class="btn btn-sm btn-quiet" type="button" data-shared-right="' + esc(x.puppy_id) + '">They are right</button></span></li>');
    });
    var sd = a.status_differs || [];
    if (sd.length) out.push(group('<b>' + plural(sd.length, 'puppy', 'puppies') + '</b> ' + (sd.length === 1 ? 'has' : 'have') + ' a different status in the kennel\'s own editor', sd.map(function (x) {
      return { name: x.business_name || 'A breeder', breeder_id: x.breeder_id, detail: esc(x.puppy) + ' is ' + AVAIL[x.availability] + ' here and ' + AVAIL[x.source_status] + ' in the editor' };
    }), 'Open'));
    if (a.needs_review) out.push(li('<b>' + plural(a.needs_review, 'payment') + '</b> to review, where money arrived and no listing went live', '#/payments?status=needs_review', 'Open'));
    if (a.open_disputes) out.push(li('<b>' + plural(a.open_disputes, 'payment') + '</b> disputed and still open', '#/payments?status=disputed', 'Open'));
    var failed = (a.failed_jobs || []).map(function (j) { return JOB_NAMES[j.job] || j.job; });
    if (a.publish_error) failed.unshift('The last publish');
    if (failed.length) out.push(li('<b>' + esc(failed.join(', ')) + '</b> failed', '#/publish', 'Details', a.publish_error ? esc(a.publish_error.error) : ''));
    if (a.close_requests) out.push(li('<b>' + plural(a.close_requests, 'breeder') + '</b> asked to close their account', '#/breeders?status=closing', 'Open'));
    if (a.held) out.push(li('<b>' + plural(a.held, 'listing') + '</b> on hold', '#/listings?filter=held', 'Open'));
    if (a.unpublished_changes) out.push(li('<b>' + plural(a.unpublished_changes, 'change') + '</b> not on the public site yet', '#/publish', 'Publish'));
    return out;
  }

  var num = function (n) { return Number(n || 0).toLocaleString('en-US'); };
  /* The change against the week before, as words with an arrow so it never rests on color. */
  function change(p) {
    if (!p.before) return '<i class="ov-chg">' + (p.now ? 'none the week before' : 'none either week') + '</i>';
    var pct = Math.round((p.now - p.before) / p.before * 100);
    var dir = pct > 0 ? 'up' : pct < 0 ? 'down' : 'flat';
    return '<i class="ov-chg ov-' + dir + '">' + (dir === 'flat' ? 'Same as' : (dir === 'up' ? '\u25B2 up ' : '\u25BC down ') + Math.abs(pct) + '% on') + ' the week before (' + num(p.before) + ')</i>';
  }
  var DAY_FMT = { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' };
  var dayName = function (d) { return new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', DAY_FMT); };
  /* A week of daily page views as seven thin bars, one hue, rounded at the top and sitting on the
     baseline. Hovering or focusing a bar names the day and its count, and a hidden table carries
     the same figures for a screen reader. */
  function spark(daily) {
    var max = Math.max.apply(null, daily.map(function (x) { return x.n; }).concat([1]));
    var W = 140, H = 36, gap = 2, bw = (W - gap * (daily.length - 1)) / daily.length;
    var bars = daily.map(function (x, i) {
      var h = x.n ? Math.max(2, Math.round(x.n / max * (H - 2))) : 0, xx = i * (bw + gap), y = H - h, r = Math.min(4, h / 2, bw / 2);
      var path = h ? 'M' + xx + ',' + H + 'V' + (y + r) + 'Q' + xx + ',' + y + ' ' + (xx + r) + ',' + y + 'H' + (xx + bw - r) + 'Q' + (xx + bw) + ',' + y + ' ' + (xx + bw) + ',' + (y + r) + 'V' + H + 'Z' : '';
      return '<g class="ov-bar" tabindex="0" data-tip="' + esc(dayName(x.day) + ': ' + plural(x.n, 'page view')) + '"><rect x="' + xx + '" y="0" width="' + bw + '" height="' + H + '" fill="transparent"></rect>' +
        (path ? '<path d="' + path + '"></path>' : '') + '</g>';
    }).join('');
    return '<div class="ov-spark"><svg viewBox="0 0 ' + W + ' ' + (H + 1) + '" preserveAspectRatio="none" aria-hidden="true">' + bars +
      '<line x1="0" x2="' + W + '" y1="' + (H + 0.5) + '" y2="' + (H + 0.5) + '"></line></svg><span class="ov-tip" aria-hidden="true"></span>' +
      '<table class="ov-sr"><caption>Page views each day</caption>' + daily.map(function (x) { return '<tr><th scope="row">' + esc(dayName(x.day)) + '</th><td>' + num(x.n) + '</td></tr>'; }).join('') + '</table></div>';
  }
  function wireSpark(root) {
    $$('.ov-spark', root).forEach(function (box) {
      var tip = $('.ov-tip', box), def = '';
      var show = function (e) { var g = e.target.closest('.ov-bar'); tip.textContent = g ? g.dataset.tip : def; };
      box.addEventListener('mouseover', show); box.addEventListener('focusin', show);
      box.addEventListener('mouseleave', function () { tip.textContent = def; }); box.addEventListener('focusout', function () { tip.textContent = def; });
    });
  }
  var KIND_NAMES = { website: 'website', breeder_page: 'breeder page', apply: 'application', reserve: 'reserve', phone: 'phone', email: 'email', facebook: 'Facebook' };

  /* What is moving (Alex, 2026-12-29): the top three breeds, breeders and puppies of the last 30 days, each opening its full
     list on Reports. Reports is for owners, so staff see the names without the links. */
  function movingCard(m, owner) {
    var col = function (title, show, rows, word) {
      return '<div><h3>' + (owner ? '<a href="#/reports?tab=moving&amp;show=' + show + '">' + title + '</a>' : title) + '</h3><ul>' + (rows.length ? rows.map(function (r) {
        return '<li><span>' + esc(r.name) + (r.breed ? ' <span class="muted">' + esc(r.breed) + '</span>' : '') + '</span><span>' + (word === 'placed' ? num(r.n) + ' placed' : num(r.n) + (r.n === 1 ? ' view' : ' views')) + '</span></li>';
      }).join('') : '<li><span class="muted">None yet</span></li>') + '</ul></div>';
    };
    return '<section class="card ov-moving" id="ov-moving"><h2>What is moving, last 30 days</h2><div class="ov-three">' + col('Breeds placing puppies', 'breeds', m.breeds, 'placed') +
      col('Breeders placing puppies', 'breeders', m.breeders, 'placed') + col('Puppies families are looking at', 'puppies', m.puppies, 'views') + '</div></section>';
  }

  function overview() {
    Promise.all([refreshStats(), api('GET', '/api/attention'), api('GET', '/api/overview')]).then(function (r) {
      var todo = waitingItems(r[1]), f = r[2], n = f.nudge, o = f.owner;
      var line = function (text, href, btn) { return '<li><span>' + text + '</span>' + (href ? '<a class="btn btn-sm" href="' + href + '">' + (btn || 'Open') + '</a>' : '') + '</li>'; };
      var nudges = [];
      if (n.no_live) nudges.push(line('<b>' + plural(n.no_live, 'approved breeder') + '</b> ' + (n.no_live === 1 ? 'has' : 'have') + ' no puppies for sale on the site', '#/breeders?status=no_live'));
      if (n.no_views) nudges.push(line('<b>' + plural(n.no_views, 'puppy', 'puppies') + '</b> for sale had no views in the last 7 days', '#/listings?filter=no_views'));
      if (n.drafts) nudges.push(line('<b>' + plural(n.drafts, 'draft') + '</b> ' + (n.drafts === 1 ? 'is' : 'are') + ' not yet paid for', '#/listings?filter=drafts'));
      if (n.signing_up) nudges.push(line('<b>' + plural(n.signing_up, 'breeder') + '</b> started signing up and ' + (n.signing_up === 1 ? 'has' : 'have') + ' not finished', '#/breeders?status=signing_up'));
      var ownerCard = '';
      if (o) {
        var kinds = (o.contact_kinds || []).filter(function (k) { return k.n; });
        /* The split by link began on December 12, 2026, so until it covers the whole 30 days the line says when it began. */
        var since = o.contact_kinds_partial ? ' (counted since ' + new Date(o.contact_kinds_from + 'T12:00:00Z').toLocaleDateString('en-US', { month: 'long', day: 'numeric', timeZone: 'UTC' }) + ')' : '';
        ownerCard = '<section class="card" id="ov-owner"><h2>Last 30 days <span class="ov-owner-tag">Owner</span></h2><ul class="attention">' +
          line('<b>' + plural(o.approved_30, 'new breeder') + '</b> approved', o.approved_30 ? '#/breeders?status=new' : '') +
          line('<b>' + money(o.payments_30.cents || 0) + '</b> from ' + plural(o.payments_30.count, 'listing payment'), '#/payments', 'Payments') +
          line('<b>' + plural(o.puppies_live, 'puppy', 'puppies') + '</b> on the site, <b>' + plural(o.breeders_approved, 'approved breeder') + '</b>') +
          line('How families reached breeders' + since + ': ' + (kinds.length ? kinds.map(function (k) { return esc(KIND_NAMES[k.kind] || k.kind) + ' ' + num(k.n); }).join(', ') : 'no contacts yet')) +
          '</ul></section>';
      }
      shell(head('Overview', 'What is waiting on you, how the site is bringing families to breeders, and who needs a nudge.') +
        '<section class="card" id="attention"><h2>Waiting on you</h2>' + (todo.length ? '<ul class="attention">' + todo.join('') + '</ul>' : '<p class="muted">Nothing is waiting on you right now.</p>') + '</section>' +
        '<div class="stats ov-figs">' +
          '<div class="stat"><span>Page views, last 7 days</span><b>' + num(f.visits.now) + '</b>' + change(f.visits) + spark(f.visits.daily) + '</div>' +
          '<div class="stat"><span>Puppy page views, last 7 days</span><b>' + num(f.puppy_views.now) + '</b>' + change(f.puppy_views) + '</div>' +
          '<div class="stat"><span>Clicks to breeders, last 7 days</span><b>' + num(f.contacts.now) + '</b>' + change(f.contacts) + '</div>' +
          '<div class="stat"><span>Puppies placed, last 30 days</span><b>' + num(f.placed_30) + '</b><i class="ov-chg">' + plural(f.listed_30, 'new puppy', 'new puppies') + ' listed</i></div>' +
        '</div>' + movingCard(f.moving, !!o) +
        '<div class="cols"><section class="card" id="ov-nudge"><h2>Who needs a nudge</h2>' + (nudges.length ? '<ul class="attention">' + nudges.join('') + '</ul>' : '<p class="muted">Nobody needs a nudge right now.</p>') + '</section>' +
        ownerCard + '</div>');
      wireSpark($('#app'));
      $$('[data-shared-right]').forEach(function (b) {
        b.addEventListener('click', function () {
          b.disabled = true;
          api('POST', '/api/puppies/' + b.dataset.sharedRight + '/shared-photos-right', {}).then(function () { toast('Taken off the list'); overview(); })
            .catch(function (err) { b.disabled = false; toast(err.message); });
        });
      });
    });
  }

  // ------------------------------------------------------------ breeders
  var BREEDER_HEAD = sh('name', 'Breeder') + sh('where', 'Where', 'hide-sm') + sh('status', 'Status') + sh('live', 'Live', 'num') + sh('joined', 'Joined', 'hide-md');
  var STATUS_ORDER = { queue: 0, signing_up: 1, approved: 2, suspended: 3, declined: 4 };
  var BREEDER_SORTS = {
    name: function (b) { return b.business_name || b.email; }, where: function (b) { return [b.state, b.city].filter(Boolean).join(' '); },
    status: function (b) { return STATUS_ORDER[b.status === 'pending' ? (b.profile_submitted_at ? 'queue' : 'signing_up') : b.status]; },
    live: function (b) { return b.public_puppies; }, joined: function (b) { return b.created_at; },
  };
  var BREEDER_FIRST = { live: -1, joined: -1 };
  function breederRow(b) {
    return '<tr class="clickable" data-open="' + esc(b.id) + '" tabindex="0" aria-label="Open ' + esc(b.business_name || b.email) + '"><td><b>' + esc(b.business_name || '(no name yet)') + '</b><span class="sub">' + esc(b.email) + (b.legacy ? ', imported from Wix' : '') + '</span></td>' +
      '<td class="hide-sm">' + esc([b.city, b.state].filter(Boolean).join(', ')) + '</td><td>' + breederPill(b) + '</td><td class="num">' + b.public_puppies + ' of ' + b.puppies + '</td><td class="hide-md">' + esc(day(b.created_at)) + '</td></tr>';
  }
  // Alex, 2026-11-12. A breeder on a phone: the logo, the name across, then the state and live puppies. Long kennel names
  // needed the whole first line, so the state sits on the second, and the email is in the drawer.
  function breederPhone(b) {
    return mrow({ square: true, contain: true, photo: b.logo_url ? { src: b.logo_url + '&size=card' } : null, name: esc(b.business_name || '(no name yet)'),
      sub: '<span class="chips">' + breederPill(b) + '</span> ' + esc(b.public_puppies + ' of ' + b.puppies + ' live' + (b.legacy ? ', from Wix' : '')), title: b.email, acts: '' });
  }
  function breederText(b) { return [b.business_name, b.email, b.city, b.state, b.public_email, b.public_phone].join(' '); }

  function approvals() {
    Promise.all([refreshStats(), api('GET', '/api/breeders?status=queue')]).then(function (r) {
      shell(head('Approvals', 'Breeders who finished their profile and accepted the terms, oldest first. Open one to approve or decline.') +
        listPanel({ id: 'queue', find: 'Search the queue' }));
      list($('#queue'), { rows: r[1], head: BREEDER_HEAD, row: breederRow, mrow: breederPhone, text: breederText, sorts: BREEDER_SORTS, sortFirst: BREEDER_FIRST,
        emptyTitle: 'Nobody is waiting', emptyText: 'New breeders appear here once they submit their profile.', wire: function (box) { wireRows(box, breederDrawer); } });
      var id = state.route.split('?')[0].split('/')[1]; if (id) breederDrawer(id);
    });
  }

  // Workplan A9. Photos the quality check held back while photo_check_route is review.
  function photoReviewScreen() {
    Promise.all([refreshStats(), api('GET', '/api/photo-review')]).then(function (r) {
      var rows = r[1];
      shell(head('Photo review', 'Photos the quality check did not pass. Keep one to put it on the listing, or send it back and the breeder is emailed what is wrong. This queue fills only while the photo check setting is review; by default breeders are told straight away.') +
        (rows.length ? '<div class="review-grid" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:1rem">' + rows.map(function (x) {
          return '<section class="card" data-id="' + esc(x.id) + '" style="margin:0"><img src="' + esc(x.url) + '/card" alt="Photo of ' + esc(x.puppy) + '" style="width:100%;border-radius:6px" loading="lazy">' +
            '<p class="small"><b>' + esc(x.puppy) + '</b>, ' + esc(x.business_name || '') + '</p><p class="small muted">' + esc((x.messages || []).join(' ')) + '</p>' +
            '<div class="btn-row"><button class="btn btn-sm btn-primary" data-decide="keep">Keep</button><button class="btn btn-sm" data-decide="send_back">Send back</button></div></section>';
        }).join('') + '</div>' : '<section class="card"><p class="muted">No photos are waiting.</p></section>'), true);
      $$('[data-decide]').forEach(function (b) {
        b.addEventListener('click', function () {
          b.disabled = true;
          api('POST', '/api/photo-review/' + b.closest('[data-id]').dataset.id + '/' + b.dataset.decide, {})
            .then(function () { toast(b.dataset.decide === 'keep' ? 'Kept' : 'Sent back to the breeder'); photoReviewScreen(); })
            .catch(function (err) { b.disabled = false; toast(err.message); });
        });
      });
    });
  }

  // Workplan A5. Reports families sent from the site's Report a listing form.
  function reportedScreen() {
    var f = params().status || '';
    Promise.all([refreshStats(), api('GET', '/api/listing-reports' + (f ? '?status=' + f : ''))]).then(function (r) {
      var rows = r[1];
      shell(head('Reported listings', 'Reports families sent from a puppy or breeder page. Hold the listing or open the breeder to suspend them, then mark the report handled or dismissed.') +
        seg('reported', f ? 'status=' + f : '', [['', 'Open'], ['status=closed', 'Closed']], 'Report status') +
        (rows.length ? rows.map(function (x) {
          return '<section class="card report" data-id="' + esc(x.id) + '"><h2 style="margin:0 0 .3rem">' + esc(x.puppy_name ? x.puppy_name + ' from ' + (x.business_name || '') : (x.business_name || 'A breeder')) + '</h2>' +
            '<p class="small muted">' + esc(when(x.created_at)) + ' · ' + esc(x.reason_label) + (x.breeder_status !== 'approved' ? ' · breeder ' + esc(x.breeder_status) : '') + (x.operator_hold ? ' · listing on hold' : '') + '</p>' +
            '<p style="white-space:pre-wrap">' + esc(x.details) + '</p>' +
            '<p class="small">' + (x.reporter_email ? 'Reply to <a href="mailto:' + esc(x.reporter_email) + '">' + esc(x.reporter_email) + '</a>' : 'No reply address given.') + '</p>' +
            (x.status === 'open'
              ? '<div class="field"><label for="n-' + esc(x.id) + '">Private note</label><input id="n-' + esc(x.id) + '" type="text"></div><div class="btn-row">' +
                (x.puppy_id && !x.operator_hold ? '<button class="btn btn-sm" data-hold="' + esc(x.puppy_id) + '">Hold the listing</button>' : '') +
                '<a class="btn btn-sm" href="#/breeders/' + encodeURIComponent(x.breeder_id) + '">Open the breeder</a>' +
                '<button class="btn btn-sm btn-primary" data-close="handled">Mark handled</button><button class="btn btn-sm btn-quiet" data-close="dismissed">Dismiss</button></div>'
              : '<p class="small muted">' + esc(x.status === 'handled' ? 'Handled' : 'Dismissed') + ' by ' + esc(x.closed_by) + ' on ' + esc(when(x.closed_at)) + (x.note ? ': ' + esc(x.note) : '') + '</p>') +
            '</section>';
        }).join('') : '<section class="card"><p class="muted">' + (f ? 'No closed reports yet.' : 'No open reports. Families can report a listing from any puppy or breeder page.') + '</p></section>'), true);
      $$('[data-close]').forEach(function (b) {
        b.addEventListener('click', function () {
          var card = b.closest('.report');
          api('POST', '/api/listing-reports/' + card.dataset.id + '/' + b.dataset.close, { note: $('input', card).value })
            .then(function () { toast(b.dataset.close === 'handled' ? 'Marked handled' : 'Dismissed'); reportedScreen(); }).catch(function (err) { toast(err.message); });
        });
      });
      $$('[data-hold]').forEach(function (b) {
        b.addEventListener('click', function () {
          b.disabled = true;
          api('POST', '/api/puppies/' + b.dataset.hold + '/hold', { on: true }).then(function () { toast('Listing on hold'); reportedScreen(); })
            .catch(function (err) { b.disabled = false; toast(err.message); });
        });
      });
    });
  }

  function breeders() {
    var p = params(), f = p.status || '';
    Promise.all([refreshStats(), api('GET', '/api/breeders' + (f ? '?status=' + f : ''))]).then(function (r) {
      var tabs = [['', 'All'], ['status=queue', 'Waiting'], ['status=signing_up', 'Signing up'], ['status=approved', 'Approved'], ['status=suspended', 'Suspended'], ['status=declined', 'Declined'], ['status=closing', 'Asked to close']];
      // The overview's lists (2026-12-21) show as a tab only while open, so the row of tabs stays as it was.
      var extra = { no_live: 'No puppies for sale', 'new': 'Approved in 30 days' };
      if (extra[f]) tabs.push(['status=' + f, extra[f]]);
      shell(head('Breeders', 'Every breeder account, including the ones imported from Wix. Open one to see their puppies, payments and history.',
        '<button class="btn btn-primary" type="button" id="add-breeder">Add a breeder</button>') +
        listPanel({ id: 'breeders', find: 'Name, email or town', q: p.q, tabs: seg('breeders', f ? 'status=' + f : '', tabs, 'Breeder status') }));
      $('#add-breeder').addEventListener('click', addBreederDrawer);
      list($('#breeders'), { rows: r[1], head: BREEDER_HEAD, row: breederRow, mrow: breederPhone, text: breederText, sorts: BREEDER_SORTS, sortFirst: BREEDER_FIRST,
        emptyTitle: 'No breeders here', emptyText: 'Nobody has this status right now.', wire: function (box) { wireRows(box, breederDrawer); } });
      var id = state.route.split('?')[0].split('/')[1]; if (id) breederDrawer(decodeURIComponent(id));
    });
  }

  /* Alex, 2026-11-05. An operator adds a kennel with its whole profile. It is approved at once and
     Puppy Connection access is recorded, so Manage as this breeder works straight away. The server
     checks the profile with the portal's own rules, and the invitation goes only when ticked. */
  function addBreederDrawer() {
    api('GET', '/api/breeds').then(function (breeds) {
      openDrawer('Add a breeder', '<form id="add-form" novalidate>' +
        '<p class="hint">The kennel is approved as soon as you add it, with Puppy Connection access recorded, so you can open it with Manage as this breeder to add litters and puppies. The breeder accepts the listing terms when they first sign in.</p>' +
        field('email', 'Main contact email', '', { type: 'email', hint: 'The address they sign in with. It can already be the main contact of other kennels.' }) +
        field('business_name', 'Business name', '') +
        '<div class="grid-2">' + field('public_phone', 'Public phone', '', { type: 'tel' }) + field('public_email', 'Public email', '', { type: 'email' }) + '</div>' +
        '<div class="grid-2">' + field('city', 'Town or city', '') + field('state', 'State', '') + '</div>' +
        field('website_url', 'Website', '', { type: 'url', hint: 'Starts with https://' }) +
        field('contact_name', 'Contact name', '', { hint: 'Private, for Puppy Connection only.' }) +
        field('description', 'About their kennel', '', { textarea: true }) +
        field('facebook_url', 'Facebook page', '', { type: 'url', hint: 'Optional. A facebook.com address.' }) +
        '<fieldset class="breed-picks" id="add-breeds"><legend>Breeds they raise</legend>' + breeds.map(function (r) {
          return '<label class="check"><input type="checkbox" name="breed" value="' + esc(r.id) + '"> ' + esc(r.name) + '</label>';
        }).join('') + '</fieldset>' +
        '<label class="check"><input type="checkbox" id="add-invite"> Email the main contact an invitation to choose a password</label>' +
        '<p class="hint">Leave it unticked to send the invitation later from Who signs in.</p>' +
        '<div class="btn-row"><button class="btn btn-primary" type="submit">Add breeder</button><button class="btn btn-quiet" type="button" data-cancel>Cancel</button></div></form>',
      function (d) {
        var f = $('#add-form', d);
        if (window.PCPicker) window.PCPicker.checks($('#add-breeds', d), { label: 'Find a breed', none: 'No other breed matches that' });
        $('[data-cancel]', d).addEventListener('click', closeDrawer);
        function send(allowDuplicate) {
          var body = formBody(f);
          body.breed_ids = $$('input[name=breed]:checked', f).map(function (c) { return c.value; });
          delete body.breed;
          body.invite = $('#add-invite', d).checked;
          if (allowDuplicate) body.allow_duplicate = true;
          var btn = $('button[type=submit]', f); btn.disabled = true;
          var old = $('.error', f); if (old) old.remove();
          return api('POST', '/api/breeders', body).then(function (r) {
            toast(r.invite_error ? 'Breeder added. The invitation was not sent: ' + r.invite_error : r.invited ? 'Breeder added and invitation sent' : 'Breeder added');
            refreshStats();
            location.hash = '#/breeders/' + encodeURIComponent(r.breeder.id);
          }).catch(function (err) {
            btn.disabled = false;
            if (err.status === 409 && !allowDuplicate) {
              return window.pcAsk(err.message, { yes: 'Add anyway' }).then(function (yes) { if (yes) return send(true); });
            }
            showError(f, err);
          });
        }
        f.addEventListener('submit', function (e) { e.preventDefault(); send(false); });
      });
    }).catch(function (err) { toast(err.message); });
  }

  /* Workplan A19 and A20. A breeder's moms and dads with their health testing, and every document
     with who can see it. Operators open private documents here, and nobody else can. */
  function docLinks(docs) {
    return docs.map(function (d) {
      return '<li><a href="' + esc(d.url) + '" target="_blank" rel="noopener">' + esc(d.title) + '</a> <span class="muted small">' + esc(d.kind_label) + '</span> ' +
        '<span class="pill ' + (d.visibility === 'public' ? 'pill-ok' : '') + '">' + (d.visibility === 'public' ? 'Families can see it' : 'Private') + '</span></li>';
    }).join('');
  }
  /* migrations/0105. The kennel's health guarantee and the signing links sent to families. Print
     opens the signed copy, the breeder's guarantee with its signature page, to give the breeder a
     paper copy (the client, 2026-11-28). */
  function guaranteeAdmin(data) {
    var signed = (data.signings || []).filter(function (s) { return s.status === 'signed'; }).length, waiting = (data.signings || []).filter(function (s) { return s.status === 'waiting'; }).length;
    var g = data.guarantee, list = data.signings || [];
    if (!g && !list.length) return '';
    var words = { signed: 'Signed', waiting: 'Waiting to be signed', expired: 'Link ran out' };
    return foldPn(data.breeder.id + ':guarantee', 'Health guarantee', (g
      ? '<p class="small"><a href="' + esc(g.file) + '" target="_blank" rel="noopener">' + esc(g.title) + '</a> <span class="muted small">' + (g.pdf ? 'PDF' : 'image') + '</span> ' +
        '<span class="pill ' + (g.visibility === 'public' ? 'pill-ok' : '') + '">' + (g.visibility === 'public' ? 'Families can see it' : 'Private') + '</span></p>'
      : '<p class="muted small">No guarantee on the profile now. Signed guarantees below keep the copy they were sent with.</p>') +
      (list.length ? '<ul class="sg-admin" style="list-style:none;margin:.4rem 0 0;padding:0">' + list.map(function (s) {
        return '<li style="padding:.45rem 0;border-top:1px solid var(--line)"><b>' + esc(s.puppy_name) + '</b> <span class="pill ' + (s.status === 'signed' ? 'pill-ok' : s.status === 'waiting' ? 'pill-warn' : '') + '">' + words[s.status] + '</span>' +
          '<div class="small">' + (s.status === 'signed'
            ? 'Signed by ' + esc(s.signed_name) + ' on ' + esc(day(s.signed_at)) + '. Link sent to ' + esc(s.family_name) + ', ' + esc(s.family_email) + '.'
            : 'Sent to ' + esc(s.family_name) + ', ' + esc(s.family_email) + ' on ' + esc(day(s.sent_at)) + '.') + '</div>' +
          (s.copy ? '<div class="btn-row" style="margin-top:.3rem"><a class="btn btn-sm" href="' + esc(s.copy) + '" target="_blank" rel="noopener">Print signed copy</a></div>' : '') + '</li>';
      }).join('') + '</ul>' : ''),
      '<span class="hint">' + ([signed ? signed + ' signed' : '', waiting ? waiting + ' waiting to be signed' : ''].filter(Boolean).join(', ') || 'None signed yet') + '</span>');
  }
  /* Alex, 2026-12-24. Moms and dads fold in three layers: the section, a line each with the photo, name
     and registration, and then that parent's tests and health records. What is open stays open when the
     drawer redraws after a photo or a face is saved. */
  var parentsOpen = {};
  function parentsAdmin(parents, pups, breederId) {
    var open = parentsOpen[breederId] || {}, pupDocs = [];
    var faces = parents.filter(function (p) { return p.photo_url && p.focus_x == null; }).length;
    pups.forEach(function (p) { (p.documents || []).forEach(function (doc) { pupDocs.push({ pup: p, doc: doc }); }); });
    return (parents.length ? '<details class="pn" id="parents-pn"' + (open.section ? ' open' : '') + '><summary class="pn-hd"><h3>Moms and dads</h3>' + pnCount(parents.length) +
      (faces ? '<span class="pill pill-warn">' + plural(faces, 'face') + ' to set</span>' : '') + PN_SP + '<span class="mr-tg" aria-hidden="true"></span></summary>' +
      '<div class="pn-bd"><div class="ctab c-par"><div class="crow chead" aria-hidden="true"><span></span><span>Name</span><span>Parent</span><span>Registration</span><span></span></div>' + parents.map(function (p) {
      var on = !!open[p.id];
      var card = p.photo_url ? p.photo_url.replace('?', '/card?') : '';
      // Alex, 2026-11-10. A photo through the same checks as the breeder's, and the face, flagged until a point is set.
      var items = '<label role="menuitem" tabindex="0" for="pa-up-' + esc(p.id) + '">' + (p.photo_url ? 'Replace photo' : 'Add photo') + '</label>' +
        (p.photo_url ? '<button type="button" role="menuitem" data-parent-face="' + esc(p.id) + '">Set the face</button>' : '');
      return '<div class="cwrap"><div class="crow" data-parent-row>' + (card ? '<img src="' + esc(card) + '" alt="" loading="lazy">' : '<div class="thumb-empty">No photo</div>') +
        '<div class="c-name"><b>' + esc(p.name) + '</b>' + (p.archived_at ? ' <span class="muted small">removed from the picker</span>' : '') +
          (p.photo_url && p.focus_x == null ? ' <span class="pill pill-warn">Face not set</span>' : '') + '</div>' +
        '<span class="c-a">' + (p.sex === 'female' ? 'Mom' : 'Dad') + '</span>' +
        '<span class="c-b">' + esc([p.registry, p.registration].filter(Boolean).join(' ')) + '</span>' +
        '<div class="ra"><button type="button" class="lk" data-parent-more="' + esc(p.id) + '" aria-expanded="' + on + '" aria-controls="pa-more-' + esc(p.id) + '" aria-label="Details for ' + esc(p.name) + '">' + (on ? 'Hide' : 'Details') + '</button>' +
          dotsMenu('More for ' + p.name, items) +
          '<input id="pa-up-' + esc(p.id) + '" type="file" accept="image/*" hidden data-parent-photo="' + esc(p.id) + '"></div></div>' +
        '<p class="notice notice-alert small" data-parent-err="' + esc(p.id) + '" hidden></p>' +
        '<div class="c-more" id="pa-more-' + esc(p.id) + '"' + (on ? '' : ' hidden') + '><p>' + (p.test_labels.length ? esc(p.test_labels.join(', ')) : 'No tests picked') + (p.health_other ? '. Other: ' + esc(p.health_other) : '') + '</p>' +
          (p.documents.length ? '<ul>' + docLinks(p.documents) + '</ul>' : '<p>No health records uploaded.</p>') + '</div></div>';
    }).join('') + '</div></div></details>' : '') +
      (pupDocs.length ? foldPn(breederId + ':docs', 'Puppy documents', '<div class="rrows">' + pupDocs.map(function (r) {
        var pub = r.doc.visibility === 'public';
        return '<div class="rrow noimg"><div class="rt"><span><b>' + esc(r.pup.name) + '</b> <span class="s">' + esc(r.doc.title) + ', ' + esc(r.doc.kind_label) + '</span></span></div>' +
          '<div class="ra"><span class="pill ' + (pub ? 'pill-ok' : '') + '">' + (pub ? 'Families' : 'Staff only') + '</span><a class="lk" href="' + esc(r.doc.url) + '" target="_blank" rel="noopener">View</a></div></div>';
      }).join('') + '</div>', pnCount(pupDocs.length)) : '');
  }

  /* Tap the face on a mom or dad photo (Alex, 2026-11-10). The parent card on a puppy page is 4:3 at
     every width (css/style.css .parent-card img), so that is the one shape previewed. Fresh reads the
     breeder again, after an upload. */
  var PARENT_CARDS = [{ label: 'Card on the puppy page', ratio: 4 / 3 }];
  function parentFace(breederId, parentId, list, fresh) {
    return (fresh ? api('GET', '/api/breeders/' + breederId).then(function (x) { return x.parents || []; }) : Promise.resolve(list)).then(function (parents) {
      var q = parents.filter(function (x) { return x.id === parentId; })[0];
      if (!q || !q.photo_url || !window.pcFacePick) return breederDrawer(breederId);
      return pcFacePick({ src: q.photo_url, name: q.name, what: 'dog', fx: q.focus_x, fy: q.focus_y, cards: PARENT_CARDS }).then(function (r) {
        if (!r) return breederDrawer(breederId);
        return api('PUT', '/api/parents/' + parentId + '/photo/focus', r).then(function () { toast(fresh ? 'Photo framed' : 'Face saved'); breederDrawer(breederId); });
      });
    });
  }
  function wireParentPhotos(d, data) {
    var bid = data.breeder.id, open = parentsOpen[bid] || (parentsOpen[bid] = {}), sec = $('#parents-pn', d);
    if (sec) sec.addEventListener('toggle', function () { open.section = sec.open; });
    $$('[data-parent-more]', d).forEach(function (b) {
      b.closest('[data-parent-row]').addEventListener('click', function (e) {
        if (!b.contains(e.target) && e.target.closest('button, a, label, input, .dm')) return;
        var box = $('#' + b.getAttribute('aria-controls'), d), on = box.hidden;
        box.hidden = !on; open[b.dataset.parentMore] = on;
        b.setAttribute('aria-expanded', String(on)); b.textContent = on ? 'Hide' : 'Details';
      });
    });
    function fail(pid, e) { var box = $('[data-parent-err="' + pid + '"]', d); if (box) { box.hidden = false; box.textContent = e.message; } }
    $$('[data-parent-photo]', d).forEach(function (input) {
      input.addEventListener('change', function () {
        var f = input.files && input.files[0], pid = input.dataset.parentPhoto;
        if (!f) return;
        var label = $('label[for="' + input.id + '"]', d);
        if (label) label.textContent = 'Checking photo…';
        // The portal's screen first (photoscreen.js), then the server's floor and quality check.
        // Alex, 2026-11-20. A photo the check refuses can be used anyway, after staff say so.
        screenForStaff(f, 'dog').then(function () { return shrinkImage(f); }).then(function (sz) {
          var path = '/api/parents/' + pid + '/photo';
          return rawApi('POST', path, sz.full).catch(function (e) {
            if (e.status !== 422 || !e.data || !e.data.photo_check) throw e;
            return pcAsk(e.message + ' Use it anyway?', { yes: 'Use anyway' }).then(function (ok) {
              if (!ok) throw new Error('skip');
              return rawApi('POST', path + '?override=1', sz.full);
            });
          }).then(function () { return sz.card ? rawApi('POST', path + '/card', sz.card).catch(function () {}) : null; });
        }).then(function () { toast('Photo added'); return parentFace(bid, pid, null, true); }).catch(function (e) {
          input.value = '';
          if (label) label.textContent = 'Try another photo';
          if (e.message !== 'skip') fail(pid, e);
        });
      });
    });
    $$('[data-parent-face]', d).forEach(function (b) {
      b.addEventListener('click', function () { parentFace(bid, b.dataset.parentFace, data.parents || [], false).catch(function (e) { fail(b.dataset.parentFace, e); }); });
    });
  }

  /* Alex, 2026-12-06, from the breeder screen Amber approved. A dark header with who the breeder
     is, their standing and the main actions. The breeder is on the left (profile, kennel, the
     people who sign in, private notes) and their listings are on the right (puppies, litters,
     moms and dads, documents, payments, activity). */
  var pupAll = {};
  function breederDrawer(id) {
    api('GET', '/api/breeders/' + id).then(function (data) {
      var b = data.breeder, x = data.extras, a = data.access || {};
      var pups = []; data.litters.forEach(function (l) { l.puppies.forEach(function (p) { if (p.publication_state !== 'archived') { p.breed = l.breed_name; pups.push(p); } }); });
      var litters = data.litters.filter(function (l) { return !l.archived_at; });
      var actions = {
        pending: b.profile_submitted_at ? '<button class="btn btn-sm btn-act btn-danger" data-do="decline">Decline</button><button class="btn btn-sm btn-act btn-primary" data-do="approve">Approve</button>' : '<p class="muted small">Still signing up. Approval opens when they submit their profile.</p>',
        approved: '', // Suspend is in the header's menu, since it is rarely used and took a line of its own.
        suspended: '<button class="btn btn-sm btn-act btn-primary" data-do="reinstate">Reinstate</button>',
        declined: '<button class="btn btn-sm btn-act" data-do="reopen">Reopen application</button>',
      }[b.status];
      var t = data.terms;
      var termsLine = !b.profile_submitted_at ? '' : t.accepted === t.current ? esc(t.accepted) + ', current'
        : esc(t.accepted || 'none') + ' <span class="pill pill-warn">Asked to accept ' + esc(t.current) + '</span>';
      function fx(k, v) { return v ? '<span>' + esc(k) + '</span><span>' + v + '</span>' : ''; }
      function link(u) { return u ? '<a href="' + esc(u) + '" target="_blank" rel="noopener">' + esc(String(u).replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '')) + '</a>' : ''; }
      var name = b.business_name || b.email;
      var where = [b.city, b.state].filter(Boolean).join(', ');
      var how = a.how === 'existing_arrangement' ? 'from the existing arrangement' : a.how === 'breeder' ? 'set by the breeder' : 'turned off by Puppy Connection';
      // Automated listing (migrations/0130). The key a kennel's owner editor lists with. Shown only when one was ever made.
      var lk = data.listing_key || {};
      var keyLine = !lk.created_at ? '' : lk.on
        ? 'Key on since ' + esc(day(lk.created_at)) + (lk.last_used_at ? ', last used ' + esc(day(lk.last_used_at)) : ', not used yet')
        : 'Key switched off ' + esc(day(lk.revoked_at));
      var accessLine = a.at ? (a.on ? 'On' : 'Off') + ' since ' + esc(day(a.at)) + ', ' + esc(how) + (a.on && a.by ? ' (' + esc(a.by) + ')' : '')
        : 'Off. The breeder turns it on.';

      var head = '<div class="dh-who"><span class="dh-k">' + esc([where, b.created_at ? 'joined ' + day(b.created_at) : ''].filter(Boolean).join(' · ')) + '</span>' +
          '<h2>' + esc(name) + '</h2></div>' +
        '<span class="dh-pills">' + breederPill(b) + (a.on ? '<span class="pill pill-ok">Access on</span>' : '<span class="pill">Access off</span>') +
          (b.seller_confirmed_at ? '<span class="pill pill-gold">Confirmed seller</span>' : '') + '</span>' + PN_SP +
        '<button class="btn" type="button" id="edit-profile">Edit profile</button>' +
        // Amber via Alex, 2026-12-12. The breeder's month, to read or print and mail (lib/breeder-report.js).
        '<a class="btn" href="/reports/breeders/' + encodeURIComponent(b.id) + '" target="_blank" rel="noopener">Monthly report</a>' +
        (a.on ? '<button class="btn btn-primary" type="button" id="manage-as">Manage as this breeder</button>' : '') +
        dotsMenu('More actions for ' + name, '<button type="button" role="menuitem" id="email-breeder">Email this breeder</button>' +
          '<button type="button" role="menuitem" data-show-email>Change sign-in email</button>' +
          (a.on ? '<button type="button" role="menuitem" class="x" data-access="off">Turn access off</button>'
            : '<button type="button" role="menuitem" data-access="on">Record existing management arrangement</button>') +
          (b.status === 'approved' ? '<button type="button" role="menuitem" data-listing-key="new">' + (lk.on ? 'Replace automated listing key' : 'Make automated listing key') + '</button>' : '') +
          (lk.on ? '<button type="button" role="menuitem" class="x" data-listing-key="off">Switch off automated listing key</button>' : '') +
          (b.status === 'approved' ? '<button type="button" role="menuitem" class="x" data-do="suspend">Suspend this breeder</button>' : '')) +
        '<button class="dh-close" type="button" data-close>Close</button>';

      // The close request and a closed account stay at the top, where they cannot be missed.
      var alerts = (data.close_request ? '<div class="notice notice-alert" id="close-req"><p><b>Asked to close their account</b> on ' + esc(day(data.close_request.created_at)) + '.' +
          (data.close_request.reason ? ' Their reason: ' + esc(data.close_request.reason) : '') + '</p><p class="small">Nothing has been removed. Once you mark it closed, the daily job removes their profile, photos, videos, documents, listings, saved parents, people and sessions 30 days later, and keeps their payment records and activity record.</p>' +
          '<div class="btn-row"><button class="btn btn-sm" id="close-handled">Mark closed</button></div></div>' : '') +
        (data.closed ? '<div class="notice" id="closed-note"><p><b>Account closed</b> on ' + esc(day(data.closed.resolved_at)) + ' by ' + esc(data.closed.resolved_by || 'an operator') + '. ' +
          (data.closed.removed_at ? 'Its information was removed on ' + esc(day(data.closed.removed_at)) + '.' : 'Its information is removed by the daily job on or after ' + esc(day(data.closed.remove_after)) + '.') + '</p></div>' : '');

      /* Alex, 2026-12-24. The profile shows how to reach the breeder, how they sign in, access and breeds. The dates on
         record fold away, except the terms or the seller confirmation when either still needs the breeder. */
      var termsDue = b.profile_submitted_at && t.accepted !== t.current, sellerDue = b.profile_submitted_at && !b.seller_confirmed_at;
      var seller = fx('Confirmed seller', !b.profile_submitted_at ? '' : sellerDue ? '<span class="pill pill-warn">Not yet</span>' : esc(day(b.seller_confirmed_at)));
      var contact = fx('Name', esc(b.contact_name)) + fx('Phone', esc(b.public_phone)) + fx('Email', esc(b.public_email)) + fx('Website', link(b.website_url)) + fx('Facebook', link(x.facebook_url));
      var account = fx('Sign-in email', esc(b.email)) + (termsDue ? fx('Terms', termsLine) : '') + (sellerDue ? seller : '') + fx('Access', accessLine) + fx('Automated listing', keyLine);
      var record = fx('Submitted', esc(day(b.profile_submitted_at))) + fx('Decided', b.decided_at ? esc(day(b.decided_at)) + ' by ' + esc(b.decided_by) : '') +
        // Workplan A6. The date the breeder confirmed they are the seller, ticked once with the terms.
        (termsDue ? '' : fx('Terms', termsLine)) + (sellerDue ? '' : seller);
      var folded = !!record, more = !!folds[id + ':profile'];
      var profile = pn('Profile',
        '<div class="pf"><div class="facts">' + contact + account + '</div>' +
          (x.breeds.length ? '<div class="pf-br"><span class="muted">Breeds raised</span><div class="tags">' + x.breeds.map(function (r) { return '<span class="pill">' + esc(r.name) + '</span>'; }).join('') + '</div></div>' : '') + '</div>' +
        (folded ? '<div class="pf-more" id="pf-more"' + (more ? '' : ' hidden') + '><div class="facts">' + record + '</div></div>' : '') +
        '<div id="listing-key-box" class="notice" hidden></div>' +
        (b.status_reason ? '<p class="muted small">Reason on record: ' + esc(b.status_reason) + '</p>' : '') +
        // Workplan A13. The reference a new breeder names, beside Approve, so it can be checked first.
        (b.status === 'pending' && b.profile_submitted_at ? (data.added ? addedCard(data.added) : referenceCard(data.reference)) : '') +
        '<div id="email-box" class="pn-sub" hidden><form id="email-form" class="dsec-line"><input type="email" name="email" aria-label="Sign-in email" value="' + esc(b.email) + '">' +
          '<button class="btn btn-sm btn-act" type="submit">Change</button><button class="btn btn-sm btn-quiet" type="button" data-hide-email>Cancel</button></form>' +
          '<p class="hint">This signs them out everywhere. Send the new address an invitation from Who signs in.</p></div>' +
        '<div id="decide" class="dsec-foot">' + actions + '</div>',
        folded ? PN_SP + '<button type="button" class="lk" data-pf-more aria-controls="pf-more" aria-expanded="' + more + '">' + (more ? 'See less' : 'See more') + '</button>' : '');

      var hasPics = x.logo_url || x.kennel_url;
      var about = b.description ? '<div class="clamp" id="ken-about">' + String(b.description).split(/\n\s*\n/).map(function (p) { return '<p>' + esc(p) + '</p>'; }).join('') + '</div>' +
        '<button type="button" class="lk" data-clamp="ken-about" aria-expanded="false">Show more</button>' : '<p class="muted small">No description yet.</p>';
      var kennel = pn('Kennel', hasPics ? '<div class="ken"><div class="pics">' +
          (x.logo_url ? '<figure class="logo"><img src="' + esc(x.logo_url) + '&size=card" alt="' + esc(name) + ' logo">Logo</figure>' : '') +
          (x.kennel_url ? '<figure><img src="' + esc(x.kennel_url) + '&size=card" alt="' + esc(name) + ' kennel photo">Kennel photo</figure>' : '') + '</div><div>' + about + '</div></div>' : about,
        PN_SP + '<button type="button" class="lk" data-edit-profile>Edit</button>');

      // Plan P3.2. Private notes, never shown to the breeder.
      var notes = foldPn(id + ':notes', 'Private notes',
        '<form id="note-form"><label class="sr" for="note-body">New note</label><textarea id="note-body" name="body" style="min-height:70px" placeholder="Notes about this breeder that only staff can see"></textarea>' +
          '<div class="dsec-foot"><button class="btn btn-sm btn-act" type="submit">Add note</button></div></form>' +
        '<div id="notes">' + (data.notes.length ? notesHtml(data.notes) : '') + '</div>',
        (data.notes.length ? pnCount(data.notes.length) : '') + '<span class="hint">Staff only' + (data.notes.length ? ', last on ' + esc(day(data.notes[0].created_at)) : '<span id="no-notes">, none yet</span>') + '</span>');

      var showAll = !!pupAll[id];
      function showAllBtn(rows, key, n) { return '<button type="button" class="lk" data-show-all="' + rows + '" data-key="' + esc(key) + '" data-n="' + n + '">' + (pupAll[key] ? 'Show fewer' : 'Show all ' + n) + '</button>'; }
      var counts = [
        plural(pups.filter(function (p) { return p.is_public; }).length, 'live', 'live'),
        plural(pups.filter(function (p) { return p.payment_state === 'comped'; }).length, 'comped', 'comped'),
        plural(pups.filter(function (p) { return p.availability === 'placed'; }).length, 'placed', 'placed'),
      ].filter(function (s) { return !/^0 /.test(s); }).join(', ');
      var puppies = pn('Puppies', pups.length ? '<div class="rrows ctab c-pup' + (showAll ? ' all' : '') + '" id="pup-rows">' +
          '<div class="crow chead" aria-hidden="true"><span></span><span>Name</span><span>Breed</span><span class="c-num">Price</span><span>Status</span><span></span></div>' + pups.map(function (p, i) {
          var ph = p.photos[0], held = p.operator_hold, unlisted = p.publication_state === 'draft' || p.publication_state === 'expired';
          var items = '<button type="button" role="menuitem" data-photos-puppy="' + esc(p.id) + '">Photos</button>' +
            '<button type="button" role="menuitem" data-videos-puppy="' + esc(p.id) + '">Videos' + ((p.videos || []).length ? ' (' + p.videos.length + ')' : '') + '</button>' +
            (held ? '<button type="button" role="menuitem" data-hold="' + esc(p.id) + '" data-on="0">Release</button>'
              : '<button type="button" role="menuitem" class="x" data-hold="' + esc(p.id) + '" data-on="1">Hold</button>' +
                // Workplan A14. Off the site until the breeder uploads photos that pass the photo check.
                '<button type="button" role="menuitem" data-photo-hold="' + esc(p.id) + '">Offline until new photos</button>') +
            (unlisted ? '<button type="button" role="menuitem" data-comp="' + esc(p.id) + '">List free</button>' : '');
          return '<div class="crow' + (i >= 5 ? ' rr-x' : '') + '">' + (ph ? '<img src="' + esc(thumb(ph.url)) + '" alt="" loading="lazy">' : '<div class="thumb-empty">No photo</div>') +
            '<b class="c-name">' + esc(p.name) + '</b><span class="c-a" title="' + esc(p.breed) + '">' + esc(p.breed) + '</span><span class="c-b c-num">' + esc(money(p.price_cents)) + '</span><span class="tags">' + listingChips(p) + '</span>' +
            '<div class="ra"><button class="btn btn-sm" type="button" data-edit-puppy="' + esc(p.id) + '">Edit</button>' + dotsMenu('More for ' + p.name, items) + '</div></div>';
        }).join('') + '</div>' +
        (pups.length > 5 ? showAllBtn('pup-rows', id, pups.length) : '')
        : '<p class="muted small">None yet.</p>',
        pnCount(pups.length) + PN_SP + (counts ? '<span class="hint">' + esc(counts) + '</span>' : ''));

      var litterPn = litters.length ? pn('Litters', '<div class="rrows ctab c-lit' + (pupAll[id + ':lit'] ? ' all' : '') + '" id="lit-rows"><div class="crow chead" aria-hidden="true"><span>Breed</span><span>Born</span><span>Puppies</span><span></span></div>' + litters.map(function (l, i) {
        var n = l.puppies.filter(function (p) { return p.publication_state !== 'archived'; }).length;
        var unlisted = l.puppies.filter(function (p) { return p.publication_state === 'draft' || p.publication_state === 'expired'; }).length;
        return '<div class="crow' + (i >= 4 ? ' rr-x' : '') + '"><b class="c-name" title="' + esc(l.breed_name) + '">' + esc(l.breed_name) + '</b><span class="c-a">' + (l.born_on ? esc(day(l.born_on)) : 'No date') + '</span>' +
          '<span class="c-b">' + plural(n, 'puppy', 'puppies') + '</span><div class="ra">' +
            (unlisted ? '<button type="button" class="lk" data-comp-litter="' + esc(l.id) + '" data-n="' + unlisted + '">List ' + plural(unlisted, 'puppy', 'puppies') + ' free</button>' : '') +
            '<button type="button" class="lk" data-edit-litter="' + esc(l.id) + '">Edit</button></div></div>';
      }).join('') + '</div>' + (litters.length > 4 ? showAllBtn('lit-rows', id + ':lit', litters.length) : ''), pnCount(litters.length)) : '';

      var lastPaid = data.checkouts.filter(function (c) { return c.status === 'paid'; })[0];
      var payments = data.checkouts.length ? foldPn(id + ':payments', 'Payments', '<div class="rrows">' + data.checkouts.map(function (c) {
          return '<div class="rrow noimg"><div class="rt"><span><b>' + esc(money(c.amount_total_cents)) + '</b> <span class="s">' + esc(day(c.created_at)) + ', ' + plural(c.quantity, 'listing') + '</span></span></div><div class="ra"><span class="pill">' + esc(c.status) + '</span></div></div>';
        }).join('') + '</div>', pnCount(data.checkouts.length) + (lastPaid ? '<span class="hint">Last paid ' + esc(money(lastPaid.amount_total_cents)) + ' on ' + esc(day(lastPaid.created_at)) + '</span>' : '') +
          (data.checkouts.some(function (c) { return c.status === 'needs_review'; }) ? '<span class="pill pill-warn">To review</span>' : ''))
        : pn('Payments', '', PN_SP + '<span class="hint">None yet' + (pups.some(function (p) { return p.payment_state === 'comped'; }) ? '. Listings are comped.' : '.') + '</span>', 'flat');

      var activity = '<details class="pn"><summary class="pn-hd"><h3>Activity</h3><span class="hint">' + (data.audit.length ? 'Last on ' + esc(day(data.audit[0].at)) : 'Nothing yet') + '</span>' + PN_SP +
        (data.audit.length ? '<span class="mr-tg" aria-hidden="true"></span>' : '') + '</summary><div class="pn-bd actlog">' +
        data.audit.slice(0, 20).map(function (r) {
          return '<div><span class="muted">' + esc(when(r.at)) + '</span><span>' + esc(r.action) + ' <span class="muted">by ' + esc(r.actor) + '</span></span></div>';
        }).join('') + '</div></details>';

      openDrawer(name,
        alerts + profile + kennel + peopleSection(data) + planPanel(data.plan) + payments + notes +
        SPLIT +
        puppies + litterPn +
        // Workplan A19 and A20. The saved moms and dads, and every document, private ones included.
        parentsAdmin(data.parents || [], pups, id) + guaranteeAdmin(data) + activity,
        function (d) {
          $$('[data-do]', d).forEach(function (btn) { btn.addEventListener('click', function () { decide(d, b, btn.dataset.do); }); });
          wireHolds(d, function () { breederDrawer(id); });
          $$('[data-comp-litter]', d).forEach(function (btn) {
            btn.addEventListener('click', function () {
              askCompBasis('List the ' + plural(Number(btn.dataset.n), 'unlisted puppy', 'unlisted puppies') + ' in this litter without payment?').then(function (basis) {
                if (!basis) return;
                api('POST', '/api/litters/' + btn.dataset.compLitter + '/comp', { basis: basis }).then(function (r) { toast('Listed ' + plural(r.listed, 'puppy', 'puppies')); breederDrawer(id); })
                  .catch(function (err) { toast(err.message); });
              });
            });
          });
          var ch = $('#close-handled', d);
          if (ch) ch.addEventListener('click', function () {
            api('POST', '/api/breeders/' + b.id + '/close-request/resolve', {}).then(function () { toast('Marked closed'); refreshStats(); breederDrawer(id); })
              .catch(function (err) { showError($('#close-req', d), err); });
          });
          var eb = $('#email-box', d);
          $('[data-show-email]', d).addEventListener('click', function () { eb.hidden = false; eb.scrollIntoView({ block: 'nearest' }); $('[name=email]', eb).focus(); });
          $('[data-hide-email]', d).addEventListener('click', function () { eb.hidden = true; });
          $('#email-form', d).addEventListener('submit', function (e) {
            e.preventDefault();
            api('PUT', '/api/breeders/' + b.id + '/email', { email: $('[name=email]', d).value }).then(function () { toast('Email changed'); breederDrawer(id); })
              .catch(function (err) { showError($('#email-form', d), err); });
          });
          var nf = $('#note-form', d);
          nf.addEventListener('submit', function (e) {
            e.preventDefault();
            api('POST', '/api/breeders/' + b.id + '/notes', { body: $('#note-body', d).value }).then(function (notes) {
              $('#note-body', d).value = ''; $('#notes', d).innerHTML = notesHtml(notes); var nn = $('#no-notes', d); if (nn) nn.remove(); var er = $('.error', nf); if (er) er.remove(); toast('Note added');
            }).catch(function (err) { showError(nf, err); });
          });
          $$('#edit-profile, [data-edit-profile]', d).forEach(function (btn) { btn.addEventListener('click', function () { profileEditor(data); }); });
          // migrations/0108. The breeder email editor, addressed to the people who sign in for this kennel.
          $('#email-breeder', d).addEventListener('click', function () { location.hash = '#/list?breeder=' + encodeURIComponent(b.id); });
          // Show more on the kennel description, offered only when the text runs past four lines.
          $$('[data-clamp]', d).forEach(function (btn) {
            var box = $('#' + btn.dataset.clamp, d);
            if (box.scrollHeight <= box.clientHeight + 2) { btn.hidden = true; return; }
            btn.addEventListener('click', function () {
              var open = box.classList.toggle('open');
              btn.textContent = open ? 'Show less' : 'Show more'; btn.setAttribute('aria-expanded', String(open));
            });
          });
          $$('[data-show-all]', d).forEach(function (sa) {
            sa.addEventListener('click', function () {
              var on = $('#' + sa.dataset.showAll, d).classList.toggle('all');
              pupAll[sa.dataset.key] = on; sa.textContent = on ? 'Show fewer' : 'Show all ' + sa.dataset.n;
            });
          });
          wireFolds(d);
          var pm = $('[data-pf-more]', d);
          if (pm) pm.addEventListener('click', function () {
            var box = $('#pf-more', d); box.hidden = !box.hidden; folds[id + ':profile'] = !box.hidden;
            pm.textContent = box.hidden ? 'See more' : 'See less'; pm.setAttribute('aria-expanded', String(!box.hidden));
          });
          var ap = $('[data-add-person]', d);
          if (ap) ap.addEventListener('click', function () {
            var box = $('#person-box', d); box.hidden = !box.hidden;
            ap.textContent = box.hidden ? 'Add a person' : 'Cancel'; ap.setAttribute('aria-expanded', String(!box.hidden));
            if (!box.hidden) $('#pp-name', d).focus();
          });
          wirePeople(d, data, function () { breederDrawer(id); });
          $$('[data-edit-litter]', d).forEach(function (btn) {
            btn.addEventListener('click', function () { litterEditor(data, litters.filter(function (l) { return l.id === btn.dataset.editLitter; })[0]); });
          });
          $$('[data-edit-puppy]', d).forEach(function (btn) {
            btn.addEventListener('click', function () { puppyEditor(data, pups.filter(function (p) { return p.id === btn.dataset.editPuppy; })[0]); });
          });
          $$('[data-videos-puppy]', d).forEach(function (btn) {
            btn.addEventListener('click', function () { videoDrawer(data, pups.filter(function (p) { return p.id === btn.dataset.videosPuppy; })[0]); });
          });
          $$('[data-photos-puppy]', d).forEach(function (btn) {
            btn.addEventListener('click', function () { photoDrawer(data, pups.filter(function (p) { return p.id === btn.dataset.photosPuppy; })[0]); });
          });
          wireParentPhotos(d, data);
        }, { head: head, cls: 'rec fit' });
    });
  }

  /* Launch workplan A25 and A26. Everyone who signs in to the kennel, their invitation and
     authenticator, and the operator's controls for each, in each person's menu. */
  function peopleSection(data) {
    var people = data.people || [];
    var extra = people.filter(function (p) { return !p.main; }).length;
    return pn('Who signs in', '<div class="rrows">' + people.map(function (p) {
      var state = p.awaiting ? (p.invite_open_until ? 'Signs in to another kennel. Invited, link open until ' + day(p.invite_open_until) + ', and this kennel opens once they confirm with their password' : 'Signs in to another kennel. Waiting for them to use an invitation to this one')
        : p.password_set ? 'Has a password' : p.invite_open_until ? 'Invited, link open until ' + day(p.invite_open_until) : p.joined_at ? 'Signed in before, no password yet' : p.invited_at ? 'Invitation expired or used' : 'Not invited yet';
      var others = p.other_kennels ? ', also signs in to ' + p.other_kennels + ' other kennel' + (p.other_kennels === 1 ? '' : 's') : '';
      var items = '<button type="button" role="menuitem" data-invite="' + esc(p.email) + '">' + (p.invited_at ? 'Send invitation again' : 'Send invitation') + '</button>' +
        (p.main || p.awaiting ? '' : '<button type="button" role="menuitem" data-main="' + esc(p.member_id) + '">Make main contact</button>') +
        (p.authenticator ? '<button type="button" role="menuitem" data-reset-auth="' + esc(p.email) + '">Reset authenticator</button>' : '') +
        (p.main ? '' : '<button type="button" role="menuitem" class="x" data-remove-person="' + esc(p.member_id) + '">Remove</button>');
      return '<div class="rrow" data-person="' + esc(p.email) + '"><span class="ini" aria-hidden="true">' + esc(String(p.name || p.email || '?').trim().charAt(0).toUpperCase()) + '</span>' +
        '<div class="rt"><span><b>' + esc(p.name || p.email) + '</b>' + (p.name ? ' <span class="s">' + esc(p.email) + '</span>' : '') + (p.main ? ' <span class="pill pill-gold">Main contact</span>' : '') + '</span>' +
        '<span class="s">' + esc(state) + (p.joined_at && !p.awaiting ? ', joined ' + esc(day(p.joined_at)) : '') + (p.authenticator ? ', authenticator on' : '') + esc(others) + '</span></div>' +
        '<div class="ra">' + dotsMenu('Options for ' + (p.name || p.email), items) + '</div></div>';
    }).join('') + '</div><div id="main-choice"></div>' +
      (extra < 5 ? '<div id="person-box" class="pn-sub" hidden><form id="person-form" class="member-form" novalidate><div class="field"><label for="pp-name">Name</label><input id="pp-name" type="text" maxlength="120" autocomplete="off"></div>' +
        '<div class="field"><label for="pp-email">Email address</label><input id="pp-email" type="email" maxlength="200" autocomplete="off" required></div>' +
        '<button class="btn btn-sm btn-primary" type="submit">Add and invite</button>' +
        '<details class="also-kennels" id="pp-also"><summary>Add them to more kennels</summary>' +
        '<p class="hint">They get one email for every kennel ticked. Someone who already has a password gets access at once.</p>' +
        '<div class="field"><label for="pp-also-q">Find a kennel</label><input id="pp-also-q" type="search" autocomplete="off"></div>' +
        '<div class="also-list" id="pp-also-list"><p class="small muted">Loading kennels</p></div></details></form></div>'
        : '<p class="hint">A kennel can have five extra people. Remove someone to add another.</p>'),
      pnCount(people.length) + PN_SP + (extra < 5 ? '<button class="btn btn-sm" type="button" data-add-person aria-expanded="false" aria-controls="person-box">Add a person</button>' : ''));
  }

  function wirePeople(d, data, again) {
    var b = data.breeder;
    var fail = function (err) { toast(err.message); };
    var mg = $('#manage-as', d);
    if (mg) mg.addEventListener('click', function () {
      mg.disabled = true;
      api('POST', '/api/breeders/' + b.id + '/manage', {}).then(function (r) { window.open(r.url, '_blank', 'noopener'); mg.disabled = false; })
        .catch(function (err) { mg.disabled = false; fail(err); });
    });
    $$('[data-listing-key]', d).forEach(function (btn) {
      btn.addEventListener('click', function () {
        var who = b.business_name || b.email;
        if (btn.dataset.listingKey === 'off') {
          if (!pcConfirm(btn, 'Switch off the automated listing key for ' + who + '? Their editor stops listing and updating puppies at once. Listings already on the site stay as they are.', { yes: 'Switch it off', danger: true })) return;
          api('DELETE', '/api/breeders/' + b.id + '/listing-key').then(function () { toast('Key switched off'); again(); }).catch(fail);
          return;
        }
        var had = data.listing_key && data.listing_key.on;
        if (!pcConfirm(btn, (had ? 'Replace the automated listing key for ' + who + '? The key their editor holds now stops working at once.' : 'Make an automated listing key for ' + who + '?') + ' The key is shown once, so copy it before you leave this screen.', { yes: had ? 'Replace it' : 'Make the key', danger: had })) return;
        api('POST', '/api/breeders/' + b.id + '/listing-key', {}).then(function (r) {
          var box = $('#listing-key-box', d);
          box.innerHTML = '<p><b>Automated listing key for ' + esc(who) + '</b>. This is the only time it is shown. Copy it into the kennel’s editor now. If it is lost, make a new one.</p>' +
            '<div class="dsec-line"><input type="text" readonly aria-label="Automated listing key" value="' + esc(r.key) + '"><button class="btn btn-sm" type="button" id="copy-listing-key">Copy</button></div>';
          box.hidden = false;
          $('#copy-listing-key', box).addEventListener('click', function () {
            var input = $('input', box); input.select();
            (navigator.clipboard ? navigator.clipboard.writeText(input.value) : Promise.reject()).then(function () { toast('Key copied'); }).catch(function () { document.execCommand('copy'); toast('Key copied'); });
          });
          box.scrollIntoView({ block: 'center' });
        }).catch(fail);
      });
    });
    // Subscription plans. Premier on or off for this kennel, and a limit of your own.
    var pf = $('#plan-settings', d);
    if (pf) pf.addEventListener('submit', function (e) {
      e.preventDefault();
      api('PUT', '/api/breeders/' + b.id + '/plan', { premier_enabled: $('#plan-premier', d).checked, list_free: $('#plan-free', d).checked, limit_override: $('#plan-limit', d).value.trim() || null })
        .then(function () { toast('Plan settings saved'); again(); }).catch(fail);
    });
    $$('[data-access]', d).forEach(function (btn) {
      btn.addEventListener('click', function () {
        var on = btn.dataset.access === 'on';
        if (!pcConfirm(btn, on ? 'Record that Puppy Connection already manages ' + (b.business_name || b.email) + '? This turns access on.' : 'Turn Puppy Connection access off for ' + (b.business_name || b.email) + '? Any open Puppy Connection session on their account ends at once.', on ? { yes: 'Record it' } : { yes: 'Turn access off', danger: true })) return;
        api('PUT', '/api/breeders/' + b.id + '/access', { on: on }).then(function () { toast(on ? 'Access recorded' : 'Access turned off'); again(); }).catch(fail);
      });
    });
    $$('[data-invite]', d).forEach(function (btn) {
      btn.addEventListener('click', function () {
        btn.disabled = true;
        api('POST', '/api/breeders/' + b.id + '/people/invite', { email: btn.dataset.invite }).then(function () { toast('Invitation sent'); again(); })
          .catch(function (err) { btn.disabled = false; fail(err); });
      });
    });
    $$('[data-reset-auth]', d).forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!pcConfirm(btn, 'Reset the authenticator for ' + btn.dataset.resetAuth + '? It turns off, their recovery codes stop working, and they can set it up again after signing in with their password.', { yes: 'Reset', danger: true })) return;
        api('POST', '/api/breeders/' + b.id + '/people/reset-authenticator', { email: btn.dataset.resetAuth }).then(function () { toast('Authenticator reset'); again(); }).catch(fail);
      });
    });
    $$('[data-remove-person]', d).forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (!pcConfirm(btn, 'Remove this person? They are signed out at once and can no longer sign in to this kennel.', { yes: 'Remove', danger: true })) return;
        api('DELETE', '/api/breeders/' + b.id + '/people/' + btn.dataset.removePerson).then(function () { toast('Person removed'); again(); }).catch(fail);
      });
    });
    $$('[data-main]', d).forEach(function (btn) {
      btn.addEventListener('click', function () {
        var box = $('#main-choice', d);
        box.innerHTML = '<form class="card" id="main-form"><fieldset class="field"><legend>What happens to ' + esc(b.email) + ', the current main email</legend>' +
          '<label class="check"><input type="radio" name="old" value="keep" checked> Keep it as a person who can sign in</label>' +
          '<label class="check"><input type="radio" name="old" value="remove"> Remove it, and sign it out everywhere</label></fieldset>' +
          '<div class="btn-row"><button class="btn btn-sm btn-primary" type="submit">Make main contact</button><button class="btn btn-sm btn-quiet" type="button" data-cancel>Cancel</button></div></form>';
        $('[data-cancel]', box).addEventListener('click', function () { box.innerHTML = ''; });
        $('#main-form', box).addEventListener('submit', function (e) {
          e.preventDefault();
          api('POST', '/api/breeders/' + b.id + '/people/main', { member_id: btn.dataset.main, old: $('input[name=old]:checked', box).value })
            .then(function () { toast('Main contact changed'); again(); }).catch(function (err) { showError($('#main-form', box), err); });
        });
        box.scrollIntoView({ block: 'nearest' });
      });
    });
    var pf = $('#person-form', d);
    // Alex, 2026-10-31. The other kennels load when the picker first opens, so the page itself does not wait on them.
    var also = $('#pp-also', d);
    if (also) also.addEventListener('toggle', function () {
      if (!also.open || also.dataset.loaded) return;
      also.dataset.loaded = '1';
      api('GET', '/api/breeders').then(function (rows) {
        var list = $('#pp-also-list', d);
        rows = rows.filter(function (r) { return r.id !== b.id && r.status !== 'closed'; })
          .sort(function (x, y) { return String(x.business_name || x.email).localeCompare(String(y.business_name || y.email)); });
        list.innerHTML = rows.map(function (r) {
          return '<label class="check" data-name="' + esc(String(r.business_name || r.email).toLowerCase()) + '"><input type="checkbox" value="' + esc(r.id) + '"> ' +
            esc(r.business_name || r.email) + (r.status !== 'approved' ? ' <span class="muted small">(' + esc(r.status) + ')</span>' : '') + '</label>';
        }).join('') || '<p class="small muted">There are no other kennels.</p>';
      }).catch(function (err) { $('#pp-also-list', d).innerHTML = '<p class="small">' + esc(err.message) + '</p>'; });
    });
    var aq = $('#pp-also-q', d);
    if (aq) aq.addEventListener('input', function () {
      var t = aq.value.trim().toLowerCase();
      $$('#pp-also-list label', d).forEach(function (l) { l.hidden = !!t && l.dataset.name.indexOf(t) < 0; });
    });
    if (pf) pf.addEventListener('submit', function (e) {
      e.preventDefault();
      var ids = $$('#pp-also-list input:checked', d).map(function (x) { return x.value; });
      api('POST', '/api/breeders/' + b.id + '/people', { name: $('#pp-name', d).value, email: $('#pp-email', d).value, also: ids })
        .then(function () { toast(ids.length ? 'Added to ' + (ids.length + 1) + ' kennels, one email sent' : 'Person added and emailed'); again(); })
        .catch(function (err) { showError(pf, err); });
    });
  }

  /* Photos managed for a breeder, with the portal's own resizing: the browser makes a full copy
     up to 1600px and a card copy up to 640px, and the server removes camera and location details. */
  var FULL_EDGE = 1600, CARD_EDGE = 640;
  function decodeImage(file) {
    if (window.createImageBitmap) return createImageBitmap(file, { imageOrientation: 'from-image' });
    return new Promise(function (ok, fail) {
      var im = new Image(), u = URL.createObjectURL(file);
      im.onload = function () { URL.revokeObjectURL(u); ok(im); };
      im.onerror = function () { URL.revokeObjectURL(u); fail(new Error('decode')); };
      im.src = u;
    });
  }
  function drawImage(src, edge) {
    var w = src.width, h = src.height, k = Math.min(1, edge / Math.max(w, h));
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    var g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, c.width, c.height);
    return new Promise(function (ok) {
      c.toBlob(function (b) { if (b && b.type === 'image/webp') return ok(b); c.toBlob(function (j) { ok(j); }, 'image/jpeg', 0.85); }, 'image/webp', 0.82);
    });
  }
  function shrinkImage(file) {
    return decodeImage(file).then(function (src) {
      return drawImage(src, FULL_EDGE).then(function (full) {
        return drawImage(src, CARD_EDGE).then(function (card) { if (src.close) src.close(); return { full: full && full.size < file.size ? full : file, card: card }; });
      });
    }).catch(function () { return { full: file, card: null }; });
  }
  function rawApi(method, path, blob) {
    return window.pcSaveAsking(function (names) { return rawSend(method, path + (names.length ? (path.indexOf('?') < 0 ? '?' : '&') + 'confirm=' + names.join(',') : ''), blob); })
      .catch(function (e) { throw e.asked ? new Error('skip') : e; });
  }
  function rawSend(method, path, blob) {
    return fetch(path, { method: method, credentials: 'same-origin', headers: { 'content-type': blob.type || 'application/octet-stream' }, body: blob })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) {
        if (!r.ok) { var err = new Error(d.error || 'Something went wrong.'); err.status = r.status; err.data = d; throw err; }
        return d;
      }); });
  }
  // Alex, 2026-11-20. Staff adding photos for a breeder may use one the browser screen refuses for
  // size, after saying so. The dark question already lets them go on.
  function screenForStaff(file, what) {
    return window.pcScreenPhoto(file, what).catch(function (e) {
      if (e.message === 'skip') throw e;
      return pcAsk(e.message + ' Use it anyway?', { yes: 'Use anyway' }).then(function (ok) { if (!ok) throw new Error('skip'); });
    });
  }
  // Imported Wix photos are only served through a Wix resize address, as thumb() does at list size.
  function photoThumb(url) {
    return url && url.indexOf('wixstatic.com') >= 0 && url.indexOf('/v1/') < 0 ? url + '/v1/fill/w_320,h_240,al_t,q_80,enc_auto/i.jpg' : url;
  }
  /* Alex, 2026-12-08. A puppy's videos, from its menu on the breeder screen, as Photos is. Staff
     watch, remove and add them, and a video still processing is checked every few seconds until
     Stream finishes it. */
  function videoDrawer(data, p, notice) {
    api('GET', '/api/puppies/' + p.id + '/videos').then(function (V) {
      var live = V.videos.filter(function (v) { return v.status !== 'error'; });
      var can = V.on && live.length < V.max;
      var mins = Math.round((V.max_seconds || 120) / 6) / 10;
      var limits = 'Up to ' + V.max + (V.max === 1 ? ' video' : ' videos') + ', ' + mins + (mins === 1 ? ' minute' : ' minutes') + ' and 200 MB each.';
      openDrawer('Videos of ' + p.name,
        (V.videos.length ? '<div class="vgrid">' + V.videos.map(function (v) {
          var body = v.status === 'ready' && v.iframe
            ? '<div style="position:relative;padding-top:56.25%"><iframe src="' + esc(v.iframe) + '" title="Video of ' + esc(p.name) + '" loading="lazy" style="position:absolute;inset:0;width:100%;height:100%;border:0" allow="encrypted-media; picture-in-picture" allowfullscreen></iframe></div>'
            : '<p class="small muted">' + (v.status === 'error' ? 'This video could not be processed. Remove it and add it again.' : 'Processing. It shows here, and on the site, when it is ready.') + '</p>';
          return '<div class="video" data-id="' + esc(v.id) + '" data-status="' + esc(v.status) + '">' + body +
            '<button type="button" class="btn btn-sm btn-danger" data-remove-vid>Remove video</button></div>';
        }).join('') + '</div>' : '<p class="muted">No videos yet.</p>') +
        (!V.on ? '<p class="small muted">Video uploads are switched off.</p>'
          : can ? '<div class="field"><label for="vid-add">Add a video</label><input id="vid-add" type="file" accept="video/*"><div class="hint">' + esc(limits) + '</div></div>'
          : '<p class="small muted">' + esc(p.name) + ' has the most videos a puppy can have. Remove one to add another.</p>') +
        '<p class="small" id="vid-prog" hidden></p><p class="notice notice-alert small" id="vid-err" hidden></p>' +
        '<div class="btn-row"><button class="btn btn-quiet" type="button" data-back>Back to the breeder</button></div>',
        function (d) {
          var err = $('#vid-err', d), prog = $('#vid-prog', d);
          function fail(e) { prog.hidden = true; err.hidden = false; err.textContent = e.message; }
          function again(note) { videoDrawer(data, p, note); }
          if (notice) { err.hidden = false; err.textContent = notice; }
          $('[data-back]', d).addEventListener('click', backToBreeder(data).back);
          $$('[data-remove-vid]', d).forEach(function (b) {
            b.addEventListener('click', function () {
              if (!pcConfirm(b, 'Remove this video from ' + p.name + '?', { yes: 'Remove', danger: true })) return;
              b.disabled = true;
              api('DELETE', '/api/videos/' + b.closest('.video').dataset.id).then(function () { toast('Video removed'); again(); })
                .catch(function (e) { b.disabled = false; fail(e); });
            });
          });
          var waiting = $$('.video[data-status=processing], .video[data-status=uploading]', d).map(function (el) { return el.dataset.id; });
          if (waiting.length) {
            var tries = 0;
            var poll = setInterval(function () {
              if (!document.body.contains(d) || ++tries > 60) return clearInterval(poll);
              Promise.all(waiting.map(function (id) { return api('POST', '/api/videos/' + id + '/check', {}); })).then(function (rs) {
                if (rs.some(function (r) { return r.status === 'ready' || r.status === 'error'; })) { clearInterval(poll); again(); }
              }).catch(function () { clearInterval(poll); });
            }, 5000);
          }
          var input = $('#vid-add', d);
          if (!input) return;
          input.addEventListener('change', function () {
            var file = input.files && input.files[0];
            if (!file) return;
            err.hidden = true;
            if (file.size > V.max_bytes) { input.value = ''; return fail(new Error('That video is larger than 200 MB. A shorter clip, or one saved at a lower quality, will fit.')); }
            input.disabled = true;
            var started = null;
            api('POST', '/api/puppies/' + p.id + '/videos', {}).then(function (r) {
              started = r.id;
              return new Promise(function (ok, no) {
                var fd = new FormData(); fd.append('file', file);
                var xhr = new XMLHttpRequest();
                xhr.open('POST', r.upload_url);
                xhr.upload.onprogress = function (e) { if (e.lengthComputable) { prog.hidden = false; prog.textContent = 'Uploading ' + Math.round(e.loaded / e.total * 100) + '%'; } };
                xhr.onload = function () { if (xhr.status < 300) ok(r); else no(new Error(xhr.status === 413 ? 'That video is too large.' : 'The video service refused the upload (' + xhr.status + '). Try again.')); };
                xhr.onerror = function () { no(new Error('The video could not be sent to the video service. Try again, and if it happens again, let Alex know.')); };
                xhr.send(fd);
              });
            }).then(function (r) {
              prog.textContent = 'Uploaded. Processing the video.';
              return api('POST', '/api/videos/' + r.id + '/check', {});
            }).then(function () { toast('Video added'); again(); })
              .catch(function (e) {
                input.disabled = false; input.value = '';
                fail(e);
                // An upload that never finished is taken back off the puppy, so it does not hold a place.
                if (started) api('DELETE', '/api/videos/' + started).catch(function () {});
              });
          });
        }, { from: backToBreeder(data).from });
    }).catch(function (e) { toast(e.message); });
  }

  function photoDrawer(data, p, notice) {
    api('GET', '/api/puppies/' + p.id + '/photos').then(function (photos) {
      openDrawer('Photos of ' + p.name, WIDE +
                (photos.length > 1 ? '<div class="photo-batch"><button type="button" class="btn btn-sm btn-quiet" data-pick-all>Select all</button>' +
                  '<button type="button" class="btn btn-sm btn-danger" data-remove-picked disabled>Remove selected</button></div>' : '') +
                (photos.length ? '<ul class="admin-photos">' + photos.map(function (ph, i) {
          return '<li data-id="' + esc(ph.id) + '"><img src="' + esc(photoThumb(ph.card || ph.url)) + '" alt="Photo ' + (i + 1) + ' of ' + esc(p.name) + '" decoding="async">' +
            (photos.length > 1 ? '<label class="photo-pick" title="Select to remove"><input type="checkbox" data-pick aria-label="Select photo ' + (i + 1) + ' to remove"></label>' : '') +
            '<div class="btn-row"><button class="btn btn-sm" data-move="-1"' + (i ? '' : ' disabled') + ' aria-label="Move earlier">Earlier</button>' +
            '<button class="btn btn-sm" data-move="1"' + (i < photos.length - 1 ? '' : ' disabled') + ' aria-label="Move later">Later</button>' +
            '<button class="btn btn-sm" data-face>Face</button>' +
            '<button class="btn btn-sm btn-danger" data-remove>Remove</button></div>' + (i ? '' : '<span class="small muted">Shown first' + (ph.focus_x == null ? ', face not set' : '') + '</span>') +
            // Alex, 2026-11-10. A photo the quality check holds back is not on the site, so staff see why.
            (ph.quality === 'sent_back' ? '<span class="small" style="color:var(--danger,#9b2c2c)">Sent back, not on the site. ' + esc((ph.messages || []).join(' ')) + '</span>'
              : ph.quality === 'review' ? '<span class="small muted">Waiting in Photo review, not on the site yet.</span>'
              : ph.quality === 'pending' ? '<span class="small muted">Being checked, not on the site yet.</span>' : '') +
            // Alex, 2026-11-20. Staff can put a held photo on the listing anyway.
            (ph.quality === 'sent_back' || ph.quality === 'review' || ph.quality === 'pending' ? '<button class="btn btn-sm" data-use>Use anyway</button>' : '') + '</li>';
        }).join('') + '</ul>' : '<p class="muted">No photos yet.</p>') +
        '<div class="field"><label for="ph-add">Add photos</label><input id="ph-add" type="file" accept="image/*" multiple></div>' +
        '<p class="notice notice-alert small" id="ph-err" hidden></p>' +
        '<div class="btn-row"><button class="btn btn-quiet" type="button" data-back>Back to the breeder</button></div>',
      function (d) {
        var err = $('#ph-err', d);
        function fail(e) { err.hidden = false; err.textContent = e.message; }
        if (notice) { err.hidden = false; err.textContent = notice; }
        function again() { photoDrawer(data, p); }
        $('[data-back]', d).addEventListener('click', backToBreeder(data).back);
        $('#ph-add', d).addEventListener('change', function (e) {
          var files = Array.prototype.slice.call(e.target.files || []);
          var chain = Promise.resolve(), fresh = [], added = 0, notes = [];
          // Alex, 2026-11-10. The breeder's own checks: the browser screen (photoscreen.js), then the
          // quality check once the card copy is up. A photo that does not pass stays off the site.
          files.forEach(function (f) {
            chain = chain.then(function () {
              return screenForStaff(f).then(function () { return shrinkImage(f); }).then(function (sz) {
                return rawApi('POST', '/api/puppies/' + p.id + '/photos', sz.full).then(function (r) {
                  return (sz.card ? rawApi('POST', '/api/photos/' + r.id + '/card', sz.card).catch(function () {}) : Promise.resolve())
                    .then(function () { return api('POST', '/api/photos/' + r.id + '/check', {}).catch(function () { return { quality: 'pending' }; }); })
                    .then(function (c) {
                      added += 1;
                      if (c.quality !== 'sent_back') fresh.push(r.id);
                      if (c.quality === 'pass' || !c.quality) { /* on the site */ }
                      else if (c.quality === 'sent_back') notes.push(f.name + ' did not pass the photo check and is not on the site. ' + (c.messages || []).join(' ') + ' Use anyway puts it on the listing.');
                      else if (c.quality === 'review') notes.push(f.name + ' waits in Photo review.');
                      else notes.push(f.name + ' is still being checked and goes on the site when it passes.');
                    });
                });
              }).catch(function (e3) { if (e3.message !== 'skip') notes.push(e3.message); });
            });
          });
          // Tap the face (Alex, 2026-11-04). A new photo goes first, so the batch is read back to front.
          // Alex, 2026-12-11, from Hope: the face is set on each new photo in turn.
          chain.then(function () {
            if (added) toast(added === 1 ? 'Photo added' : added + ' photos added');
            if (fresh.length) return faceRun(fresh.reverse(), notes.join(' '));
            if (notes.length) return photoDrawer(data, p, notes.join(' '));
            again();
          }).catch(function (e2) { fail(e2); });
        });
        // Alex, 2026-11-01. Tick several photos and remove them in one go.
        var picks = $$('[data-pick]', d), pickBtn = $('[data-remove-picked]', d), pickAll = $('[data-pick-all]', d);
        function picked() { return picks.filter(function (c) { return c.checked; }); }
        function syncPicks() {
          if (!pickBtn) return;
          var n = picked().length;
          pickBtn.disabled = !n;
          pickBtn.textContent = n ? 'Remove ' + n + (n === 1 ? ' photo' : ' photos') : 'Remove selected';
          if (pickAll) pickAll.textContent = n === picks.length ? 'Clear selection' : 'Select all';
        }
        picks.forEach(function (c) { c.addEventListener('change', syncPicks); });
        if (pickAll) pickAll.addEventListener('click', function () { var all = picked().length !== picks.length; picks.forEach(function (c) { c.checked = all; }); syncPicks(); });
        if (pickBtn) pickBtn.addEventListener('click', function () {
          var ids = picked().map(function (c) { return c.closest('li').dataset.id; });
          if (!ids.length || !pcConfirm(pickBtn, 'Remove ' + ids.length + (ids.length === 1 ? ' photo' : ' photos') + ' from ' + p.name + '?', { yes: 'Remove', danger: true })) return;
          pickBtn.disabled = true;
          var done = 0, chain = Promise.resolve();
          ids.forEach(function (id) { chain = chain.then(function () { return api('DELETE', '/api/photos/' + id).then(function () { done += 1; }); }); });
          chain.then(function () { toast(done + (done === 1 ? ' photo removed' : ' photos removed')); again(); }).catch(function (e) { fail(e); again(); });
        });
        /* Tap the face (Alex, 2026-11-04). Fresh tells it to read the photo list again, after an upload or a move. */
        function pickFace(id, asCover, fresh) {
          (fresh ? api('GET', '/api/puppies/' + p.id + '/photos') : Promise.resolve(photos)).then(function (list) {
            var ph = list.filter(function (x) { return x.id === id; })[0];
            if (!ph || !window.pcFacePick) return again();
            return pcFacePick({ src: ph.card || ph.url, name: p.name, fx: ph.focus_x, fy: ph.focus_y }).then(function (r) {
              if (!r) return again();
              return api('PUT', '/api/photos/' + id + '/focus', r).then(function () { toast(asCover ? 'Cover framed' : 'Face saved'); again(); });
            });
          }).catch(function (e) { fail(e); });
        }
        /* Alex, 2026-12-11, from Hope. After a batch of new photos, Tap the face opens on each one in
           turn and saves each face as it goes, then the photos come back with a note of how many were
           set. One new photo is the single picker as before. */
        function faceRun(ids, note) {
          var set = 0;
          return api('GET', '/api/puppies/' + p.id + '/photos').then(function (list) {
            function end() {
              if (ids.length === 1) { if (set) toast('Cover framed'); }
              else toast(set === ids.length ? 'Faces set on all ' + ids.length + ' new photos' : 'Faces set on ' + set + ' of ' + ids.length + ' new photos. Set the rest with Face on each photo.');
              photoDrawer(data, p, note || undefined);
            }
            function step(i) {
              if (i >= ids.length) return end();
              var ph = list.filter(function (x) { return x.id === ids[i]; })[0];
              if (!ph || !window.pcFacePick) return step(i + 1);
              return pcFacePick({ src: ph.card || ph.url, name: p.name, fx: ph.focus_x, fy: ph.focus_y, step: { n: i + 1, of: ids.length } }).then(function (r) {
                if (!r || r.stop) return end();
                if (r.skip) return step(i + 1);
                return api('PUT', '/api/photos/' + ids[i] + '/focus', r).then(function () { set += 1; return step(i + 1); });
              });
            }
            return step(0);
          }).catch(function (e) { photoDrawer(data, p, e.message); });
        }
        $$('[data-face]', d).forEach(function (b) {
          b.addEventListener('click', function () { var id = b.closest('li').dataset.id; pickFace(id, photos[0] && photos[0].id === id, false); });
        });
        $$('[data-remove]', d).forEach(function (b) {
          b.addEventListener('click', function () {
            if (!pcConfirm(b, 'Remove this photo from ' + p.name + '?', { yes: 'Remove', danger: true })) return;
            api('DELETE', '/api/photos/' + b.closest('li').dataset.id).then(function () { toast('Photo removed'); again(); }).catch(fail);
          });
        });
        $$('[data-use]', d).forEach(function (b) {
          b.addEventListener('click', function () {
            b.disabled = true;
            api('POST', '/api/photos/' + b.closest('li').dataset.id + '/use', {}).then(function () { toast('Photo on the listing'); again(); })
              .catch(function (e) { b.disabled = false; fail(e); });
          });
        });
        $$('[data-move]', d).forEach(function (b) {
          b.addEventListener('click', function () {
            var ids = photos.map(function (x) { return x.id; }), id = b.closest('li').dataset.id;
            var i = ids.indexOf(id), j = i + Number(b.dataset.move);
            if (j < 0 || j >= ids.length) return;
            ids.splice(j, 0, ids.splice(i, 1)[0]);
            api('PUT', '/api/puppies/' + p.id + '/photo-order', { ids: ids }).then(function () { if (j === 0) pickFace(id, true, true); else again(); }).catch(fail);
          });
        });
      }, { from: backToBreeder(data).from });
    });
  }

  function notesHtml(notes) {
    return notes.length ? notes.map(function (n) {
      return '<div class="note"><span class="small muted">' + esc(when(n.created_at)) + ', ' + esc(n.author) + '</span><p>' + esc(n.body) + '</p></div>';
    }).join('') : '<p class="muted small">No notes yet.</p>';
  }

  /* Plan P3.1. Editing on the breeder's behalf. Each form is checked on the server by the same
     rules the portal uses, and the audit records the operator as the one who made the change. */
  function field(name, label, value, opts) {
    opts = opts || {};
    var id = 'e-' + name;
    var input = opts.textarea ? '<textarea id="' + id + '" name="' + name + '"' + (opts.rows ? ' style="min-height:' + opts.rows + 'px"' : '') + '>' + esc(value == null ? '' : value) + '</textarea>'
      : opts.select ? '<select id="' + id + '" name="' + name + '"' + (opts.search ? ' data-search' : '') + '>' + opts.select.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(value == null ? '' : value) === String(o[0]) ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>'
        : '<input id="' + id + '" name="' + name + '" type="' + (opts.type || 'text') + '" value="' + esc(value == null ? '' : value) + '"' + (opts.mode ? ' inputmode="' + opts.mode + '"' : '') + '>';
    return '<div class="field"><label for="' + id + '">' + esc(label) + '</label>' + input + (opts.hint ? '<div class="hint">' + esc(opts.hint) + '</div>' : '') + '</div>';
  }
  function formBody(form) {
    var out = {};
    $$('input, select, textarea', form).forEach(function (el) { if (el.name) out[el.name] = el.value; });
    return out;
  }
  function editorDrawer(title, data, html, submit) {
    openDrawer(title, '<form id="edit-form" novalidate>' + html +
      '<div class="btn-row"><button class="btn btn-primary" type="submit">Save</button><button class="btn btn-quiet" type="button" data-back>Back to the breeder</button></div></form>',
    function (d) {
      var f = $('#edit-form', d);
      // Alex, 2026-10-31. A select marked data-search, such as the breed, takes a typed search (combo.js).
      if (window.PCPicker) $$('select[data-search]', f).forEach(function (s) { window.PCPicker.select(s, { none: 'Nothing matches that' }); });
      var nav = backToBreeder(data);
      $('[data-back]', d).addEventListener('click', nav.back);
      f.addEventListener('submit', function (e) {
        e.preventDefault();
        submit(formBody(f)).then(function () { toast('Saved'); nav.back(); }).catch(function (err) { showError(f, err); });
      });
    }, { from: backToBreeder(data).from });
  }
  function profileEditor(data) {
    var b = data.breeder;
    editorDrawer('Edit profile', data,
      '<input type="hidden" name="version" value="' + esc(b.profile_version) + '">' +
      field('business_name', 'Business name', b.business_name) +
      '<div class="grid-2">' + field('public_phone', 'Public phone', b.public_phone, { type: 'tel' }) + field('public_email', 'Public email', b.public_email, { type: 'email' }) + '</div>' +
      '<div class="grid-2">' + field('city', 'Town or city', b.city) + field('state', 'State', b.state) + '</div>' +
      field('website_url', 'Website', b.website_url, { type: 'url', hint: 'Starts with https://' }) +
      field('contact_name', 'Contact name', b.contact_name, { hint: 'Private, for Puppy Connection only.' }) +
      field('description', 'About their kennel', b.description, { textarea: true }) +
      '<p class="hint">If the public phone, email or website changes, the breeder is emailed at their sign-in address.</p>',
      function (body) { return api('PUT', '/api/breeders/' + b.id + '/profile', body); });
  }
  function litterEditor(data, l) {
    editorDrawer('Edit litter', data,
      '<input type="hidden" name="version" value="' + esc(l.version) + '">' +
      field('breed_id', 'Breed', l.breed_id, { select: data.breeds.map(function (r) { return [r.id, r.name]; }), search: true }) +
      '<div class="grid-2">' + field('born_on', 'Born', l.born_on, { type: 'date' }) + field('ready_on', 'Ready to go home', l.ready_on, { type: 'date' }) + '</div>' +
      '<div class="grid-2">' + field('mom_weight_lb', 'Mother\'s weight (lb)', l.mom_weight_lb, { mode: 'decimal' }) + field('dad_weight_lb', 'Father\'s weight (lb)', l.dad_weight_lb, { mode: 'decimal' }) + '</div>' +
      field('description', 'About the litter', l.description, { textarea: true }),
      function (body) {
        // The same rule the server holds (lib/store.js litterFields), said before the save is sent.
        if (body.born_on && body.ready_on && body.ready_on < body.born_on) return Promise.reject(new Error('The go-home date is before the birth date. Check the year on both dates.'));
        return api('PUT', '/api/litters/' + l.id, body);
      });
  }
  function puppyEditor(data, p) {
    editorDrawer('Edit ' + p.name, data,
      '<input type="hidden" name="version" value="' + esc(p.version) + '">' +
      field('name', 'Name', p.name) +
      '<div class="grid-2">' + field('sex', 'Sex', p.sex || '', { select: [['', 'Not set'], ['female', 'Female'], ['male', 'Male']] }) + field('color', 'Color', p.color) + '</div>' + field('coat', 'Coat type', p.coat || '', { hint: 'Optional, for breeds with more than one coat.' }) +
      '<div class="grid-2">' + field('price', 'Price ($)', p.price_cents == null ? '' : p.price_cents / 100, { mode: 'decimal' }) +
        field('deposit', 'Deposit ($)', p.deposit_cents == null ? '' : p.deposit_cents / 100, { mode: 'decimal' }) + '</div>' +
      field('availability', 'Status', p.availability, { select: [['available', 'Available'], ['pending', 'Pending'], ['placed', 'Placed']] }) +
      field('description', 'Description', p.description, { textarea: true }) +
      field('includes', 'Comes with', (p.includes || []).join('\n'), { textarea: true, rows: 80, hint: 'One item per line.' }) +
      field('breeder_url', 'Link to this puppy on their site', p.breeder_url, { type: 'url' }) +
      // Workplan A3. The optional details, and the videos with a Remove button each.
      '<div class="grid-2">' + field('registry', 'Registration', p.registry || '', { select: [['', 'Not set']].concat((data.registries || []).concat(p.registry && (data.registries || []).indexOf(p.registry) < 0 ? [p.registry] : []).map(function (r) { return [r, r]; })) }) +
        field('markings', 'Markings', p.markings) + '</div>' +
      field('health_notes', 'Health notes', p.health_notes, { textarea: true, rows: 70 }) +
      field('vaccinations', 'Vaccinations', p.vaccinations, { textarea: true, rows: 70 }) +
      field('deworming', 'Deworming', p.deworming, { textarea: true, rows: 70 }) +
      field('disclosures', 'Disclosures', p.disclosures, { textarea: true, rows: 70 }) +
      field('socialization', 'Socialization', p.socialization, { textarea: true, rows: 70 }) +
      field('deposit_url', 'The breeder\'s deposit link', p.deposit_url, { type: 'url' }) +
      ((p.videos || []).length ? '<div class="field"><label>Videos</label>' + p.videos.map(function (v) {
        return '<div class="small" style="margin:.3rem 0">' + (v.iframe ? '<a href="' + esc(v.iframe) + '" target="_blank" rel="noopener">Watch</a>' : esc(v.status === 'error' ? 'Could not be processed' : 'Processing')) +
          ' <button type="button" class="btn btn-sm" data-remove-video="' + esc(v.id) + '">Remove video</button></div>';
      }).join('') + '</div>' : ''),
      function (body) {
        body.includes = String(body.includes || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
        return api('PUT', '/api/puppies/' + p.id, body);
      });
  }

  // Alex, 2026-11-09. A kennel added in the breeder portal names who added it in place of a reference.
  function addedCard(a) {
    return '<div class="card ref-card" id="added-by"><h3>Added in the breeder portal</h3><p><b>' + esc(a.by) + '</b><br><span class="muted small">Added ' + esc(day(a.at)) +
      '. Main contact of ' + (a.runs === 1 ? 'one approved kennel' : a.runs + ' approved kennels') + '.</span></p></div>';
  }
  function referenceCard(r) {
    if (!r) return '<div class="card ref-card"><h3>Reference</h3><p class="muted small">None given. You can still approve them.</p></div>';
    var contact = /@/.test(r.contact) ? '<a href="mailto:' + esc(r.contact) + '">' + esc(r.contact) + '</a>' : '<a href="tel:' + esc(r.contact.replace(/[^\d+]/g, '')) + '">' + esc(r.contact) + '</a>';
    return '<div class="card ref-card"><h3>Reference</h3><p><b>' + esc(r.name) + '</b><br><span class="muted small">' + esc(r.role_label) + '</span><br>' + contact + '</p></div>';
  }
  function decide(d, b, action) {
    var box = $('#decide', d);
    var needsReason = action === 'decline' || action === 'suspend';
    var verb = { approve: 'Approve', decline: 'Decline', suspend: 'Suspend', reinstate: 'Reinstate', reopen: 'Reopen' }[action];
    if (!needsReason && action !== 'approve') { run({}); return; }
    box.className = '';
    box.innerHTML = '<form id="decide-form" class="card">' +
      (action === 'approve' ? '<p><b>Approve ' + esc(b.business_name) + '?</b> They will be emailed and can start listing right away, and their listings go live without review.</p>'
        : '<div class="field"><label for="d-reason">Private reason, for the record</label><textarea id="d-reason" name="reason" style="min-height:70px"></textarea></div>' +
          (action === 'decline' ? '<div class="field"><label for="d-msg">Message to the breeder (optional)</label><textarea id="d-msg" name="message" style="min-height:70px"></textarea></div>' : '')) +
      '<div class="btn-row"><button class="btn ' + (action === 'approve' ? 'btn-primary' : 'btn-danger') + '" type="submit">' + verb + '</button><button class="btn btn-quiet" type="button" data-cancel>Cancel</button></div></form>';
    var f = $('#decide-form', d);
    f.scrollIntoView({ block: 'nearest' });
    $('[data-cancel]', f).addEventListener('click', function () { breederDrawer(b.id); });
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      run({ reason: ($('[name=reason]', f) || {}).value, message: ($('[name=message]', f) || {}).value });
    });
    function run(body) {
      api('POST', '/api/breeders/' + b.id + '/' + action, body).then(function () {
        toast({ approve: 'Approved', decline: 'Declined', suspend: 'Suspended', reinstate: 'Reinstated', reopen: 'Reopened' }[action]);
        refreshStats().then(function () { breederDrawer(b.id); if (state.route.indexOf('approvals') === 0) approvals(); else if (state.route.indexOf('breeders') === 0) breeders(); });
      }).catch(function (err) { showError(box, err); });
    }
  }

  // ------------------------------------------------------------ listings
  function thumb(url) {
    if (url && url.indexOf('wixstatic.com') >= 0 && url.indexOf('/v1/') < 0) return url + '/v1/fill/w_120,h_90,al_t,q_80,enc_auto/i.jpg';
    return /^\/media\/[\w-]+$/.test(url || '') ? url + '/card' : url;
  }
  function listingChips(p) {
    var c = [];
    if (p.is_public) c.push('<span class="pill pill-ok">' + (p.expires_at ? 'Live until ' + esc(day(p.expires_at)) : 'Live') + '</span>');
    else if (p.publication_state === 'expired') c.push('<span class="pill pill-warn">Expired</span>');
    else if (p.publication_state === 'draft') c.push('<span class="pill">Draft</span>');
    else if (p.publication_state === 'published') c.push('<span class="pill pill-warn">Paid, hidden</span>');
    if (p.payment_state === 'comped') c.push(p.comp_basis === 'package'
      ? '<span class="pill pill-gold" title="Listed without payment because the listing package the breeder bought covers it.">Package</span>'
      : '<span class="pill pill-gold" title="Listed free. Puppy Connection waived the listing fee.">Comped</span>');
    if (p.operator_hold) c.push('<span class="pill pill-alert"' + (p.hold_reason ? ' title="' + esc(p.hold_reason) + '"' : '') + '>' + (p.hold_kind === 'photos' ? 'Offline for photos' : 'On hold') + '</span>');
    if (p.availability && p.availability !== 'available') c.push('<span class="pill">' + (p.availability === 'placed' ? 'Placed' : 'Pending') + '</span>');
    return c.join('');
  }
  function holdButton(p, phone) {
    var comp = (p.publication_state === 'draft' || p.publication_state === 'expired') ? '<button class="btn btn-sm" data-comp="' + esc(p.id) + '">List free</button>' : '';
    return comp + (p.operator_hold ? '<button class="btn btn-sm" data-hold="' + esc(p.id) + '" data-on="0">Release</button>'
      : '<button class="btn btn-sm btn-danger" data-hold="' + esc(p.id) + '" data-on="1">Hold</button>' +
        // Workplan A14. Off the site until the breeder uploads photos that pass the photo check.
        // Alex, 2026-11-12. New photos on a phone row, so the actions keep to one line.
        (phone ? '<button class="btn btn-sm" data-photo-hold="' + esc(p.id) + '" aria-label="Offline until new photos">New photos</button>'
          : '<button class="btn btn-sm" data-photo-hold="' + esc(p.id) + '">Offline until new photos</button>'));
  }
  // Alex, 2026-11-12. The phone row: the state that matters most at the right of the name, and the rest after the breed.
  function listingPhone(p, chipOnly) {
    var lead = p.operator_hold ? '<span class="pill pill-alert"' + (p.hold_reason ? ' title="' + esc(p.hold_reason) + '"' : '') + '>' + (p.hold_kind === 'photos' ? 'Offline' : 'On hold') + '</span>'
      : p.is_public ? '<span class="pill pill-ok">Live</span>'
      : p.publication_state === 'expired' ? '<span class="pill pill-warn">Expired</span>'
      : p.publication_state === 'draft' ? '<span class="pill">Draft</span>'
      : p.publication_state === 'published' ? '<span class="pill pill-warn">Paid, hidden</span>' : '';
    if (chipOnly) return lead;
    var more = [];
    if (p.operator_hold && p.hold_kind === 'photos') more.push('until new photos');
    if (p.is_public && p.expires_at) more.push('live until ' + esc(day(p.expires_at)));
    if (p.payment_state === 'comped') more.push(p.comp_basis === 'package' ? 'package' : 'comped');
    if (p.availability && p.availability !== 'available') more.push(p.availability === 'placed' ? 'placed' : 'pending');
    var photo = p.cover_ext ? { src: p.cover_ext + '/v1/fill/w_160,h_200,al_t,q_80,enc_auto/i.jpg' }
      : p.cover_id ? { src: '/media/' + p.cover_id + '/card', w: p.cover_w, h: p.cover_h, fx: p.cover_fx, fy: p.cover_fy } : null;
    return mrow({ photo: photo, name: esc(p.name), side: '<span class="mrow-price">' + esc(money(p.price_cents)) + '</span>' + lead,
      sub: esc(p.breed) + (more.length ? ', ' + more.join(', ') : ''), title: [p.breed].concat(more).join(', '), acts: holdButton(p, true) });
  }
  // Alex, 2026-11-07. A listing without payment is either covered by the listing package the breeder
  // bought, which is paid outside Puppy Connection, or free. Reports counts the two apart.
  function askCompBasis(question) {
    return pcChoose(question + ' Choose Listing package when the listing package the breeder bought covers it, or Free when Puppy Connection waives the fee.',
      [['package', 'Listing package'], ['free', 'Free']]);
  }
  function wireHolds(root, after) {
    $$('[data-hold]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        if (b.dataset.on === '1' && !pcConfirm(b, 'Take this listing off the site until you release it? The breeder sees it as paused.', { yes: 'Hold listing', danger: true })) return;
        api('POST', '/api/puppies/' + b.dataset.hold + '/hold', { on: b.dataset.on === '1' }).then(function () { toast(b.dataset.on === '1' ? 'Listing held' : 'Listing released'); after(); });
      });
    });
    $$('[data-photo-hold]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        var reason = prompt('Take this listing offline until new photos are uploaded. In a few words, what is wrong with the photos? The breeder sees this.', 'The photos are blurry. Please upload clear, well-lit photos of the puppy.');
        if (reason === null) return;
        api('POST', '/api/puppies/' + b.dataset.photoHold + '/hold', { on: true, kind: 'photos', reason: reason })
          .then(function () { toast('Offline until new photos. The breeder has been emailed.'); after(); })
          .catch(function (err) { toast(err.message); });
      });
    });
    $$('[data-comp]', root).forEach(function (b) {
      b.addEventListener('click', function () {
        askCompBasis('List this puppy without payment?').then(function (basis) {
          if (!basis) return;
          api('POST', '/api/puppies/' + b.dataset.comp + '/comp', { basis: basis }).then(function () { toast(basis === 'package' ? 'Listed under the package' : 'Listed free'); after(); })
            .catch(function (err) { toast(err.message); });
        });
      });
    });
  }
  var LISTING_HEAD = '<th></th>' + sh('name', 'Puppy') + sh('breeder', 'Breeder', 'hide-sm') + sh('price', 'Price', 'num') + sh('state', 'State') + '<th class="act hide-sm"></th>';
  var LISTING_SORTS = {
    name: function (p) { return p.name; }, breeder: function (p) { return p.business_name; }, price: function (p) { return p.price_cents; },
    state: function (p) { return (p.is_public ? 0 : p.publication_state === 'draft' ? 2 : 1) + (p.operator_hold ? 3 : 0); },
  };
  function listingRow(p) {
    return '<tr><td>' + (p.cover ? '<img class="thumb" src="' + esc(thumb(p.cover)) + '" alt="" loading="lazy">' : '<div class="thumb-empty">No photo</div>') + '</td>' +
      '<td><b>' + esc(p.name) + '</b><span class="sub">' + esc(p.breed) + '</span></td><td class="hide-sm brk">' + esc(p.business_name) + '</td>' +
      '<td class="num">' + esc(money(p.price_cents)) + '</td><td><div class="chips">' + listingChips(p) + '</div></td><td class="act hide-sm"><div class="btn-row">' + holdButton(p) + '</div></td>' +
      mcell(listingPhone(p));
  }
  function listingText(p) { return [p.name, p.breed, p.business_name].join(' '); }

  function listings() {
    var p = params(), f = p.filter || 'public';
    Promise.all([refreshStats(), api('GET', '/api/listings?filter=' + f)]).then(function (r) {
      var rows = r[1];
      var breeds = rows.map(function (x) { return x.breed; }).filter(function (b, i, a) { return b && a.indexOf(b) === i; }).sort();
      var tabs = [['filter=public', 'Live'], ['filter=drafts', 'Drafts'], ['filter=expired', 'Expired'], ['filter=held', 'On hold'], ['filter=all', 'All']];
      if (f === 'no_views') tabs.push(['filter=no_views', 'No views in 7 days']);
      shell(head('Listings', 'Every puppy on the directory and where it stands. Hold takes a listing off the site, and List free publishes one without payment.') +
        listPanel({ id: 'listings', find: 'Puppy, breed or breeder', q: p.q, pick: ['All breeds', breeds], pickSearch: true, tabs: seg('listings', 'filter=' + f, tabs, 'Listing state') }));
      list($('#listings'), { rows: rows, head: LISTING_HEAD, row: listingRow, text: listingText, pick: function (x) { return x.breed; }, sorts: LISTING_SORTS,
        emptyTitle: { public: 'Nothing is live', drafts: 'No drafts', expired: 'Nothing has expired', held: 'Nothing is on hold', all: 'No listings yet', no_views: 'Every puppy for sale was viewed this week' }[f],
        emptyText: f === 'held' ? 'Listings you hold appear here until you release them.' : '', wire: function (box) { wireHolds(box, listings); } });
    });
  }

  // ------------------------------------------------------------ search across breeders and listings
  function search() {
    var q = norm(params().q).trim();
    Promise.all([refreshStats(), api('GET', '/api/breeders'), api('GET', '/api/listings?filter=all')]).then(function (r) {
      var bs = r[1].filter(function (b) { return norm(breederText(b)).indexOf(q) >= 0; });
      var ls = r[2].filter(function (p) { return norm(listingText(p)).indexOf(q) >= 0; });
      shell(head('Search', 'Results for “' + esc(params().q || '') + '” across breeders and listings.') +
        '<h2>Breeders (' + bs.length + ')</h2>' + listPanel({ id: 'sb' }) + '<h2 style="margin-top:1.4rem">Listings (' + ls.length + ')</h2>' + listPanel({ id: 'sl' }));
      list($('#sb'), { rows: bs, head: BREEDER_HEAD, row: breederRow, mrow: breederPhone, text: breederText, sorts: BREEDER_SORTS, sortFirst: BREEDER_FIRST, emptyTitle: 'No breeders match', emptyText: '', wire: function (box) { wireRows(box, breederDrawer); } });
      list($('#sl'), { rows: ls, head: LISTING_HEAD, row: listingRow, text: listingText, sorts: LISTING_SORTS, emptyTitle: 'No listings match', emptyText: '', wire: function (box) { wireHolds(box, search); } });
    });
  }

  // ------------------------------------------------------------ payments, refunds and disputes (plan P3.8)
  var PAY_PILL = { paid: 'pill-ok', open: 'pill-gold', needs_review: 'pill-warn', failed: 'pill-alert' };
  var PAY_STATUS = { refunded: 'Refunded', partially_refunded: 'Partly refunded', disputed: 'Disputed', dispute_won: 'Dispute won', dispute_lost: 'Dispute lost' };
  function payments() {
    var p = params(), f = p.status || '';
    Promise.all([refreshStats(), api('GET', '/api/checkouts')]).then(function (r) {
      var practice = state.who.payments_mode === 'sim';
      var rows = r[1].filter(function (c) {
        return !f || (f === 'refunded' ? /refunded/.test(c.payment_status || '') : f === 'disputed' ? !!c.dispute_status : c.status === f);
      });
      var tabs = [['', 'All'], ['status=paid', 'Paid'], ['status=needs_review', 'To review'], ['status=refunded', 'Refunded'], ['status=disputed', 'Disputed'], ['status=open', 'Started']];
      shell(head('Payments', 'Every checkout a breeder has started. ' + (practice
        ? 'This copy uses the practice checkout, so a payment can be refunded here, which takes its puppies off the site and emails the breeder.'
        : 'Refunds and disputes are handled in the Stripe Dashboard, and they show up here.')) +
        listPanel({ id: 'pay', find: 'Breeder or puppy', tabs: seg('payments', f ? 'status=' + f : '', tabs, 'Payment status') }) + '<div id="family-pay"></div>');
      list($('#pay'), { rows: rows, text: function (c) { return [c.business_name, c.puppies].join(' '); },
        head: sh('at', 'Started') + sh('breeder', 'Breeder') + '<th class="hide-md">Puppies</th>' + sh('amount', 'Amount', 'num hide-sm') + sh('status', 'Status'),
        sorts: { at: function (c) { return c.created_at; }, breeder: function (c) { return c.business_name; }, amount: function (c) { return c.amount_total_cents; }, status: function (c) { return c.payment_status || c.status; } },
        sort: ['at', -1], sortFirst: { at: -1, amount: -1 },
        mrow: function (c) {
          var paid = c.payment_status && c.status === 'paid';
          var acts = !practice || !paid ? '' : (c.payment_status === 'refunded' ? '' : '<button class="btn btn-sm btn-danger" data-refund="' + esc(c.id) + '">Refund</button>') +
            (c.dispute_open ? '<button class="btn btn-sm" data-dispute="' + esc(c.id) + '" data-act="won">Dispute won</button><button class="btn btn-sm" data-dispute="' + esc(c.id) + '" data-act="lost">Dispute lost</button>'
              : '<button class="btn btn-sm" data-dispute="' + esc(c.id) + '" data-act="open">Record dispute</button>');
          var more = [c.payment_status && c.payment_status !== 'succeeded' ? (PAY_STATUS[c.payment_status] || c.payment_status) : '', c.dispute_status ? 'dispute ' + String(c.dispute_status).replace(/_/g, ' ') : ''].filter(Boolean);
          return mrow({ name: esc(c.business_name), side: '<span class="mrow-price">' + esc(money(c.amount_total_cents)) + '</span><span class="pill ' + (PAY_PILL[c.status] || '') + '">' + esc(String(c.status).replace('_', ' ')) + '</span>',
            sub: esc([when(c.created_at), c.puppies].concat(more).join(', ')), title: [c.puppies].concat(more).join(', '), acts: acts });
        },
        row: function (c) {
          var paid = c.payment_status && c.status === 'paid';
          var acts = !practice || !paid ? '' : (c.payment_status === 'refunded' ? '' : '<button class="btn btn-sm btn-danger" data-refund="' + esc(c.id) + '">Refund</button>') +
            (c.dispute_open ? '<button class="btn btn-sm" data-dispute="' + esc(c.id) + '" data-act="won">Dispute won</button><button class="btn btn-sm" data-dispute="' + esc(c.id) + '" data-act="lost">Dispute lost</button>'
              : '<button class="btn btn-sm" data-dispute="' + esc(c.id) + '" data-act="open">Record dispute</button>');
          return '<tr><td class="when">' + esc(when(c.created_at)) + '</td><td class="brk">' + esc(c.business_name) + '<span class="sub show-md">' + esc(c.puppies) + '<span class="show-sm">, ' + esc(money(c.amount_total_cents)) + '</span></span></td><td class="hide-md">' + esc(c.puppies) + '</td><td class="num hide-sm">' + esc(money(c.amount_total_cents)) + '</td>' +
            '<td><span class="pill ' + (PAY_PILL[c.status] || '') + '">' + esc(String(c.status).replace('_', ' ')) + '</span>' +
            (c.payment_status && c.payment_status !== 'succeeded' ? ' <span class="pill pill-alert">' + esc(PAY_STATUS[c.payment_status] || c.payment_status) + '</span>' : '') +
            (c.dispute_status ? '<span class="sub">Dispute ' + esc(String(c.dispute_status).replace(/_/g, ' ')) + '</span>' : '') +
            (c.review_reason ? '<span class="sub">' + esc(c.review_reason) + '</span>' : '') +
            (acts ? '<div class="btn-row row-acts">' + acts + '</div>' : '') + '</td></tr>';
        },
        emptyTitle: f ? 'Nothing here' : 'No checkouts yet', emptyText: f ? 'No payment has this status.' : 'A row appears here the moment a breeder starts paying to list.',
        wire: function (box) {
          $$('[data-refund]', box).forEach(function (b) {
            b.addEventListener('click', function () {
              var reason = prompt('Refund this payment? Its puppies come off the site and the breeder is emailed. Write a private reason, for the record.');
              if (reason == null) return;
              api('POST', '/api/checkouts/' + b.dataset.refund + '/refund', { reason: reason }).then(function () { toast('Refunded. The listings are off the site.'); payments(); })
                .catch(function (err) { toast(err.message); });
            });
          });
          $$('[data-dispute]', box).forEach(function (b) {
            b.addEventListener('click', function () {
              var act = b.dataset.act;
              var reason = act === 'open' ? prompt('Record a practice dispute on this payment. What reason did the card holder give? (optional)') : '';
              if (reason == null) return;
              api('POST', '/api/checkouts/' + b.dataset.dispute + '/dispute', { action: act, reason: reason }).then(function () { toast(act === 'open' ? 'Dispute recorded' : 'Dispute closed'); payments(); })
                .catch(function (err) { toast(err.message); });
            });
          });
        } });
      familyDeposits();
    });
  }

  /* Stripe Connect (docs/stripe-connect-plan.md). The deposits, full prices and balances families paid
     into breeders' own Stripe accounts, and the kennels that take them. Refunds and disputes happen in the breeder's Stripe. */
  function familyDeposits() {
    var box = $('#family-pay');
    if (!box) return;
    api('GET', '/api/family-payments').then(function (F) {
      if (!F.rows.length && !F.accounts.length) return;
      var st = function (r) {
        return r.status === 'needs_review' ? 'To review' : r.dispute_status ? 'Disputed' : r.refunded_cents >= r.amount_cents ? 'Refunded'
          : r.refunded_cents ? 'Partly refunded' : r.reserved ? 'Paid, puppy pending' : 'Paid';
      };
      var kinds = { deposit: 'Deposit', full: 'Full price', balance: 'Balance' };
      box.innerHTML = '<section class="card" style="margin-top:1.5rem"><h2>Payments families made to breeders</h2>' +
        '<p class="muted">Families pay these straight into the breeder\'s own Stripe account. The breeder handles refunds and disputes there.</p>' +
        (F.rows.length ? '<div class="table-wrap"><table class="list"><thead><tr><th>Paid</th><th>Breeder</th><th>Puppy</th><th>Payment</th><th class="num">Amount</th><th class="num hide-sm">Our share</th><th>Status</th></tr></thead><tbody>' +
          F.rows.map(function (r) {
            return '<tr><td class="when">' + esc(when(r.paid_at || r.created_at)) + '</td><td class="brk">' + esc(r.business_name) + '</td><td>' + esc(r.puppy_name) + '</td>' +
              '<td>' + esc(kinds[r.kind] || 'Deposit') + '</td>' +
              '<td class="num">' + esc(money(r.amount_cents)) + '</td><td class="num hide-sm">' + esc(r.fee_cents ? money(r.fee_cents) : '') + '</td>' +
              '<td>' + esc(st(r)) + (r.review_reason ? '<span class="sub">' + esc(r.review_reason) + '</span>' : '') + '</td></tr>';
          }).join('') + '</tbody></table></div>' : '<p>No payments yet.</p>') +
        '<h3>Kennels taking payments</h3><ul>' + F.accounts.map(function (a) {
          return '<li>' + esc(a.business_name) + ', Stripe account ending ' + esc(a.ending) + ' (' + (a.how === 'linked' ? 'linked' : 'set up here') + ', ' +
            (a.charges_enabled ? 'taking payments' : 'waiting on Stripe') + ')</li>';
        }).join('') + '</ul></section>';
    }).catch(function () { /* the section stays empty */ });
  }

  // ------------------------------------------------------------ breeds (plan P3.3)
  // Families waiting for each breed (migrations/0131). Nothing shows until breed alerts are on or a family has signed up.
  function waitingCard(a) {
    if (!a.form && !a.send && !a.families && !a.breeds.length) return '';
    return '<section class="card" id="waiting-card"><h2>Families waiting for a breed</h2><p class="small muted">' +
      (a.send ? 'Each family gets one email a day at most when a puppy of a breed they picked is listed.' : 'Alert emails are off, so nothing is being sent yet.') + ' ' +
      plural(a.families, 'family', 'families') + ' waiting now, and ' + plural(a.signups, 'sign-up') + ' in the last 60 days.</p>' +
      (a.breeds.length ? '<div class="table-wrap"><table class="list"><thead><tr><th>Breed</th><th class="num">Families waiting</th><th class="num">Sign-ups, 60 days</th></tr></thead><tbody>' +
        a.breeds.map(function (b) { return '<tr><td>' + esc(b.name) + '</td><td class="num">' + b.families + '</td><td class="num">' + b.signups + '</td></tr>'; }).join('') + '</tbody></table></div>' : '') + '</section>';
  }
  function breedsScreen() {
    Promise.all([refreshStats(), api('GET', '/api/breeds'), api('GET', '/api/breed-alerts')]).then(function (r) {
      shell(head('Breeds', 'The breeds breeders list under, with how many puppies each has live. The guide text is for each breed\'s page on the site.',
        '<button class="btn btn-primary" id="add-breed">Add a breed</button>') + waitingCard(r[2]) + listPanel({ id: 'breeds', find: 'Search breeds' }));
      list($('#breeds'), { rows: r[1], text: function (b) { return [b.name, b.slug].join(' '); },
        head: sh('name', 'Breed') + sh('live', 'Live', 'num') + sh('puppies', 'All puppies', 'num hide-sm') + sh('breeders', 'Breeders', 'num hide-sm') + sh('guide', 'Guide', 'hide-sm'),
        sorts: { name: function (b) { return b.name; }, live: function (b) { return b.live; }, puppies: function (b) { return b.puppies; }, breeders: function (b) { return b.breeders; }, guide: function (b) { return b.guide ? 0 : 1; } },
        sortFirst: { live: -1, puppies: -1, breeders: -1 },
        mrow: function (b) {
          return mrow({ name: esc(b.name), side: '<span class="mrow-price">' + b.live + ' live</span>' + (b.guide ? '<span class="pill pill-ok">Guide</span>' : '<span class="pill">No guide</span>'),
            sub: esc('/' + b.slug + ', ' + plural(b.puppies, 'puppy', 'puppies') + ', ' + plural(b.breeders, 'breeder')), acts: '' });
        },
        row: function (b) {
          return '<tr class="clickable" data-open="' + esc(b.id) + '" tabindex="0" aria-label="Edit ' + esc(b.name) + '"><td><b>' + esc(b.name) + '</b><span class="sub">/' + esc(b.slug) + '</span></td>' +
            '<td class="num">' + b.live + '</td><td class="num hide-sm">' + b.puppies + '</td><td class="num hide-sm">' + b.breeders + '</td>' +
            '<td class="hide-sm">' + (b.guide ? '<span class="pill pill-ok">Written</span>' : '<span class="pill">Not yet</span>') + '</td></tr>';
        },
        emptyTitle: 'No breeds yet', emptyText: 'Add the breeds breeders can list under.',
        wire: function (box) { wireRows(box, function (id) { breedDrawer(r[1].filter(function (b) { return b.id === id; })[0]); }); } });
      $('#add-breed').addEventListener('click', function () { breedDrawer(null); });
    });
  }
  function breedDrawer(b) {
    openDrawer(b ? b.name : 'Add a breed',
      '<form id="breed-form" novalidate>' + field('name', 'Breed name', b ? b.name : '') +
      (b ? '<p class="hint">Its page is at /' + esc(b.slug) + ', and that address stays the same if the breed is renamed.</p>'
        : field('slug', 'Web address (optional)', '', { hint: 'Made from the name when left blank. It must be different from every other breed.' })) +
      field('colors', 'Suggested colors', b ? (b.colors || '') : '', { hint: 'Separated by commas. Breeders pick from these when they add a puppy, and can still type their own.' }) +
      field('coats', 'Coat types', b ? (b.coats || '') : '', { hint: 'Separated by commas, such as Smooth, Long-haired, Wire-haired. Leave blank when the breed has one coat.' }) +
      field('guide', 'Breed guide', b ? b.guide : '', { textarea: true, rows: 260, hint: 'Plain paragraphs, with a blank line between them. Start a line with ## and a space to make it a section heading. {{count}}, {{price_range}}, {{deposit_range}}, {{includes}} and {{parent_weights}} fill in from this breed\'s listings each time the site updates, so no price needs typing in.' }) +
      (b && b.guide_updated_at ? '<p class="hint">Guide last changed ' + esc(when(b.guide_updated_at)) + '.</p>' : '') +
      '<div class="btn-row"><button class="btn btn-primary" type="submit">' + (b ? 'Save breed' : 'Add breed') + '</button></div></form>',
    function (d) {
      var f = $('#breed-form', d);
      f.addEventListener('submit', function (e) {
        e.preventDefault();
        var body = formBody(f);
        (b ? api('PUT', '/api/breeds/' + b.id, body) : api('POST', '/api/breeds', body))
          .then(function () { closeDrawer(); toast(b ? 'Breed saved' : 'Breed added'); breedsScreen(); }).catch(function (err) { showError(f, err); });
      });
    });
  }

  // ------------------------------------------------------------ listing terms (plan P3.4)
  // The same rule as termsHtml in portal/legal.js, with headings, "* " lists and paragraphs.
  function termsParas(body) {
    return String(body || '').split(/\n\s*\n/).map(function (x) { return x.trim(); }).filter(Boolean).map(function (para) {
      var m = /^REPLACE THIS:\s*([\s\S]*)$/.exec(para);
      if (m) return '<p class="replace-block"><b>REPLACE THIS:</b> ' + esc(m[1]) + '</p>';
      var out = [], lines = [], items = [];
      function flush() {
        if (lines.length) out.push('<p>' + lines.join('<br>') + '</p>');
        if (items.length) out.push('<ul>' + items.map(function (i) { return '<li>' + i + '</li>'; }).join('') + '</ul>');
        lines = []; items = [];
      }
      para.split('\n').forEach(function (raw) {
        var line = raw.trim(), li = /^\*\s+(.+)$/.exec(line);
        if (!line) return;
        if (li) { if (lines.length) flush(); items.push(esc(li[1])); }
        else if (line.length <= 80 && !/[.,:;!?"')\]]$/.test(line)) { flush(); out.push('<h2>' + esc(line) + '</h2>'); }
        else { if (items.length) flush(); lines.push(esc(line)); }
      });
      flush();
      return out.join('');
    }).join('');
  }
  function termsScreen() {
    Promise.all([refreshStats(), api('GET', '/api/terms')]).then(function (r) { drawTerms(r[1]); });
  }
  function drawTerms(t) {
    var placeholder = /REPLACE THIS/.test(t.draft.body);
    shell(head('Listing terms', 'The terms a breeder accepts when they submit their profile. Publishing a new version asks every breeder who accepted an older one to accept it on their next visit. Nobody is locked out while they have not.') +
      '<div class="stats">' +
        '<div class="stat"><b>' + esc(t.current.version) + '</b><span>Current version' + (t.current.published_at ? ', published ' + esc(day(t.current.published_at)) : '') + '</span></div>' +
        '<div class="stat"><b>' + t.accepted + '</b><span>Breeders on the current version</span></div>' +
        '<div class="stat"><b>' + t.waiting + '</b><span>Breeders asked to accept it</span></div></div>' +
      '<div class="cols"><form id="terms-form" class="card" novalidate><h2>Draft</h2>' +
        (placeholder ? '<p class="notice small"><b>Still a placeholder.</b> The draft holds Amber\'s REPLACE THIS marker. Replace it with her own words before launch.</p>' : '') +
        '<div class="field"><label for="terms-body">Terms text</label><textarea id="terms-body" class="terms-text" name="body">' + esc(t.draft.body) + '</textarea>' +
        '<div class="hint">A short line with no full stop at the end is a heading, a line starting with * and a space is a list item, and the other lines are paragraphs.' + (t.draft.updated_at ? ' Draft last saved ' + esc(when(t.draft.updated_at)) + ' by ' + esc(t.draft.updated_by) + '.' : '') + '</div></div>' +
        '<div class="btn-row"><button class="btn" type="submit">Save draft</button><button class="btn btn-gold" type="button" id="terms-publish">Publish as a new version</button></div></form>' +
      '<section class="card"><h2>What breeders see now</h2><div class="terms-preview">' + termsParas(t.current.body) + '</div>' +
        '<h3>Versions</h3>' + (t.versions.length ? t.versions.map(function (v) {
          return '<div class="pay-row"><span><b>' + esc(v.version) + '</b></span><span class="muted small">' + (v.published_at ? esc(day(v.published_at)) + ' by ' + esc(v.published_by) : '') + '</span>' +
            (v.version === t.current.version ? '<span class="pill pill-ok">Current</span>' : '') + '</div>';
        }).join('') : '<p class="muted small">None yet.</p>') + '</section></div>', true);
    var f = $('#terms-form');
    function save() { return api('PUT', '/api/terms/draft', { body: $('#terms-body').value }); }
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      save().then(function (t2) { toast('Draft saved'); drawTerms(t2); }).catch(function (err) { showError(f, err); });
    });
    $('#terms-publish').addEventListener('click', function () {
      if (!pcConfirm(this, 'Publish this draft as the new listing terms? Every breeder on an older version is asked to accept it the next time they open the portal.', { yes: 'Publish terms' })) return;
      save().then(function () { return api('POST', '/api/terms/publish', {}); })
        .then(function (t2) { toast('Published version ' + t2.current.version); drawTerms(t2); }).catch(function (err) { showError(f, err); });
    });
  }

  // ------------------------------------------------------------ publish (plan P3.5)
  var JOB_LABELS = {
    expiry: ['Listing expiry', 'Every morning, when listings have an end date. Warns breeders before a listing ends, then takes ended listings off the site.'],
    housekeeping: ['Housekeeping', 'Every morning. Clears used sign-in links, ended sessions and stale checkout holds.'],
    backup: ['Backup', 'Every morning. Saves every table to the photo bucket and keeps 90 days.'],
    reconcile: ['Checkout check', 'Every 15 minutes. Closes abandoned checkouts and publishes any paid listing that is not live.'],
    videos: ['Video check', 'Every 15 minutes. Finishes puppy videos once they are ready to play.'],
    photos: ['Photo check', 'Every 15 minutes. Checks new puppy photos that are still waiting for the quality check.'],
    publish: ['Publish', 'Every minute. Updates the site once the first change is 45 seconds old, with at least two minutes between builds.', 'auto'],
    build: ['Site build', 'Every 15 minutes. Checks that the last site build finished.', 'auto'],
    campaigns: ['Mailing list', 'Every 15 minutes. Sends the next batch of any email to the mailing list.'],
    alerts: ['Held alerts', 'Every 15 minutes. Sends alerts that were held back once their hour is up.', 'auto'],
    inactivity: ['Photo reminders', 'Every morning. Emails breeders whose listings need a new photo, and takes listings off the site on the photo schedule.'],
    drafts: ['Draft reminders', 'Every morning, while the setting is on. Emails breeders whose puppies are still drafts, first after a few days and then once a week.'],
    breed_alerts: ['Breed alerts', 'Every morning, while alerts are on. Emails families about new puppies of the breeds they picked, one email a day at most.'],
    links: ['Breeder link check', 'Every morning. Checks each puppy\'s link and each breeder\'s website, and lists the ones that fail.'],
    retention: ['Retention', 'Every morning. Removes a closed account 30 days after it is marked closed, deletes activity older than 2 years and payment records older than 7 years, and keeps only the address of anyone who unsubscribed.'],
  };
  // A job the cron records that this table does not name yet still shows, under its own name,
  // rather than stopping the whole screen (site review, 2026-10-23).
  function jobLabel(job) { return JOB_LABELS[job] || [job, 'Runs on its own schedule.']; }
  function jobSummary(job, r) {
    if (!r) return '';
    if (job === 'expiry') return r.off ? 'Off, because listings do not expire' : plural(r.warned || 0, 'warning') + ' sent, ' + plural(r.expired || 0, 'listing') + ' expired';
    if (job === 'drafts') return r.off ? 'Off. ' + plural(r.would_remind || 0, 'kennel') + ' would be reminded' : plural(r.reminded || 0, 'kennel') + ' reminded, ' + plural(r.emails || 0, 'email') + ' sent';
    if (job === 'breed_alerts') return r.off ? 'Off' : plural(r.families || 0, 'family', 'families') + ' emailed' + (r.failed ? ', ' + r.failed + ' refused' : '') + (r.waiting ? ', ' + r.waiting + ' waiting for tomorrow' : '');
    if (job === 'housekeeping') return (r.tokens || 0) + ' links, ' + (r.sessions || 0) + ' sessions and ' + (r.holds || 0) + ' holds cleared';
    if (job === 'retention') return plural(r.accounts_removed || 0, 'closed account') + ' removed, ' + plural(r.activity_deleted || 0, 'old activity row') + ' and ' + plural(r.checkouts_deleted || 0, 'old payment') + ' deleted';
    if (job === 'backup') return r.rows ? r.rows.toLocaleString('en-US') + ' rows, ' + Math.round((r.bytes || 0) / 1024) + ' KB' : '';
    if (job === 'reconcile') return plural(r.closed || 0, 'checkout') + ' closed, ' + (r.fulfilled || 0) + ' published';
    return r.error || '';
  }
  function publishScreen() {
    Promise.all([refreshStats(), api('GET', '/api/site'), api('GET', '/api/jobs')]).then(function (r) {
      var s = r[1];
      shell(head('Publish', 'When the public site last updated, what is waiting, and the jobs that run on their own.',
        '<button class="btn btn-gold" id="publish-now">Publish now</button>') +
        '<div class="stats">' +
          '<div class="stat"><b>' + (s.last_publish_at ? esc(day(s.last_publish_at)) : 'Never') + '</b><span>Last published' + (s.last_publish_at ? ', ' + esc(new Date(s.last_publish_at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })) : '') + '</span></div>' +
          '<div class="stat"><b>' + s.waiting + '</b><span>' + (s.waiting === 1 ? 'Change' : 'Changes') + ' waiting' + (s.dirty_since ? ' since ' + esc(when(s.dirty_since)) : '') + '</span></div>' +
          '<div class="stat"><b>' + (s.last_error ? 'Failed' : 'OK') + '</b><span>Last publish result</span></div></div>' +
        (s.last_error ? '<div class="notice notice-alert"><p><b>The last publish failed' + (s.last_error_at ? ' on ' + esc(when(s.last_error_at)) : '') + '.</b></p><p class="small">' + esc(s.last_error) + '</p></div>' : '') +
        '<section class="card"><h2>How the site updates</h2><p class="small">' + (s.mode === 'mark'
          ? 'This copy of the site reads the database live, so a change shows within about a minute and a half. Publish now records that the site is up to date. When the generated site arrives, the same button builds and publishes it.'
          : s.mode === 'hook'
            ? 'Publish now starts a fresh build of the public site from what the database shows now. The build takes a minute or two, then the changes are live. Changes also go out on their own every 15 minutes.'
            : 'Publish now asks the portal to build the site and publish it.') + '</p>' +
          (s.recent.length ? '<h3>Recent publishes</h3>' + s.recent.map(function (p) {
            return '<div class="pay-row"><span class="when small">' + esc(when(p.at)) + '</span><span class="small">' + esc(p.actor) + '</span>' +
              (p.ok ? '<span class="pill pill-ok">Published</span>' : '<span class="pill pill-alert">Failed</span>') + '</div>';
          }).join('') : '') + '</section>' +
        '<section class="card"><h2>Scheduled jobs</h2><p class="muted small">These run on their own. Run now runs one straight away.</p>' +
        '<div class="table-wrap"><table class="list"><thead><tr><th>Job</th><th class="hide-sm">Last run</th><th>Result</th><th class="act"></th></tr></thead><tbody>' +
        r[2].map(function (j) {
          var L = jobLabel(j.job);
          // Publish, the build check and held alerts are run by the portal's cron alone, so they get no Run now (lib/jobs.js).
          return '<tr><td><b>' + esc(L[0]) + '</b><span class="sub">' + esc(L[1]) + '</span></td><td class="hide-sm when">' + (j.last_run_at ? esc(when(j.last_run_at)) : '<span class="muted">Not yet</span>') + '</td>' +
            '<td>' + (j.last_error ? '<span class="pill pill-alert">Failed</span><span class="sub">' + esc(j.last_error) + '</span>' : j.last_result ? '<span class="small">' + esc(jobSummary(j.job, j.last_result)) + '</span>' : '') + '</td>' +
            '<td class="act">' + (L[2] === 'auto' || !JOB_LABELS[j.job] ? '' : '<button class="btn btn-sm" data-run="' + esc(j.job) + '">Run now</button>') + '</td>' +
            mcell(mrow({ name: esc(L[0]), side: j.last_error ? '<span class="pill pill-alert">Failed</span>' : '',
              sub: esc((j.last_run_at ? when(j.last_run_at) : 'Not yet') + (j.last_error ? ', ' + j.last_error : j.last_result ? ', ' + jobSummary(j.job, j.last_result) : '')),
              title: L[1], acts: L[2] === 'auto' || !JOB_LABELS[j.job] ? '' : '<button class="btn btn-sm" data-run="' + esc(j.job) + '">Run now</button>' }));
        }).join('') + '</tbody></table></div></section>');
      $('#publish-now').addEventListener('click', function () {
        var b = $('#publish-now'); b.disabled = true; b.textContent = 'Publishing';
        api('POST', '/api/site/publish', {}).then(function (res) { toast(res && res.nothing ? 'Nothing was waiting' : s.mode === 'hook' ? 'Build started. The site updates in a minute or two' : 'Published'); publishScreen(); })
          .catch(function (err) { toast(err.message); publishScreen(); });
      });
      $$('[data-run]').forEach(function (b) {
        b.addEventListener('click', function () {
          b.disabled = true; b.textContent = 'Running';
          api('POST', '/api/jobs/' + b.dataset.run + '/run', {}).then(function (res) { var sum = jobSummary(res.job, res); toast(jobLabel(res.job)[0] + (sum ? ': ' + sum : ' finished')); publishScreen(); })
            .catch(function (err) { toast(err.message); publishScreen(); });
        });
      });
    });
  }

  // ------------------------------------------------------------ settings
  var SETTING_LABELS = {
    listing_days: ['Days a payment lists a puppy. 0 means it stays up until removed, as a one-time payment', 'number'],
    warn_days: ['Days before expiry that breeders are warned, when listings expire', 'number'],
    suspended_listings_visible: ['Keep a suspended breeder\'s listings on the site (1 yes, 0 no)', 'number'],
    min_photos: ['Photos a puppy needs before it can be paid for', 'number'],
    max_photos: ['Most photos a puppy can have', 'number'],
    registries: ['Registries a breeder can choose for a puppy, separated by commas', 'text'],
    max_videos: ['Most videos a puppy can have (0 turns video uploads off)', 'number'],
    video_max_seconds: ['Longest video, in seconds', 'number'],
    photo_clock_start: ['The go-live date the photo clock waits for, as YYYY-MM-DD. No listing counts its four weeks from before this day. Leave it empty to start the clock now', 'text'],
    photo_clock_stop: ['Stop the photo clock at the first warning (1 yes, 0 no). While it is 1 a listing with no new photo gets one warning and is never taken offline or removed', 'number'],
    inactivity_days: ['Days with no new photo before the first email, the last email, taking a listing offline, and removing it, separated by commas. A new photo brings an offline listing back free until it is removed', 'text'],
    adopted_index_days: ['Days after a puppy is marked adopted that its page leaves Google (the page stays on the site)', 'number'],
    family_fee_percent: ['Puppy Connection\'s share of each payment a family makes to a breeder online, in whole percent (0 takes no share)', 'number'],
    draft_reminder_on: ['Email breeders whose puppies are still saved as drafts (1 on, 0 off)', 'number'],
    draft_reminder_first_days: ['Days a puppy waits as a draft before its kennel gets the first draft reminder', 'number'],
    draft_reminder_repeat_days: ['Days between draft reminders while any draft is left. A kennel never gets two in this time', 'number'],
    photo_check_route: ['Where a photo that fails the photo check goes: breeder (they are told what is wrong and upload another) or review (it waits for you in Photo review)', 'text'],
  };
  function settings() {
    Promise.all([refreshStats(), api('GET', '/api/settings')]).then(function (r) {
      var rows = r[1].filter(function (s) { return SETTING_LABELS[s.key]; });
      // The breed alert switches are Alex's to turn on, so they stay off this screen (migrations/0131).
      var fixed = r[1].filter(function (s) { return !SETTING_LABELS[s.key] && !/^breed_alert_/.test(s.key); });
      shell(head('Settings', 'How listings behave. A change here applies to the next listing, payment or expiry check.') +
        '<form id="settings" class="card"><h2>Listings</h2>' + rows.map(function (s) {
          var l = SETTING_LABELS[s.key];
          return '<div class="field"><label for="s-' + esc(s.key) + '">' + esc(l[0]) + '</label><input id="s-' + esc(s.key) + '" name="' + esc(s.key) + '" type="' + l[1] + '" value="' + esc(s.value) + '"></div>';
        }).join('') + '<button class="btn btn-primary" type="submit">Save settings</button></form>' +
        '<section class="card"><h2>Set elsewhere</h2>' + fixed.map(function (s) { return '<p class="small"><b>' + esc(s.key) + '</b>: ' + esc(s.value) + '</p>'; }).join('') +
        '<p class="hint">The listing fee is the Price in Stripe, so it is changed there and in fee_cents together. The terms version changes when new terms are published on the <a href="#/terms">Terms</a> screen.</p></section>' +
        demoCard(), true);
      wireDemo();
      var f = $('#settings');
      f.addEventListener('submit', function (e) {
        e.preventDefault();
        var body = {}; $$('input', f).forEach(function (i) { body[i.name] = i.value; });
        api('PUT', '/api/settings', body).then(function () { toast('Settings saved'); }).catch(function (err) { showError(f, err); });
      });
    });
  }

  // Plan P5.1. Reset demo data, on the staging copy only. The server refuses it anywhere else too.
  function demoCard() {
    var who = state.who;
    if (!who.demo_reset) {
      return '<section class="card" id="demo-card"><h2>Demo data</h2><p class="small">Reset demo data puts the staging copy back to the three made-up breeders. ' +
        'It works only on the staging copy, so it is switched off here.</p></section>';
    }
    return '<form class="card" id="demo-card"><h2>Reset demo data</h2>' +
      '<p class="small">This puts the staging copy back to the three made-up breeders. Buttercup Lane Puppies is signing up, Thistledown Pups is waiting for approval, and Maple Brook Doodles is approved with two litters. ' +
      'It removes every other breeder that is not one of the imported Wix listings, with their litters, puppies, photos, payments and notes, and clears sign-ins, the test mailbox and the view counts. ' +
      'The Wix listings, breeds, settings, terms and operators stay as they are. The nightly backup runs first, and nothing changes if it fails.</p>' +
      '<div class="field"><label for="demo-confirm">Type ' + esc(who.demo_phrase) + ' to confirm</label><input id="demo-confirm" name="confirm" autocomplete="off" spellcheck="false"></div>' +
      '<button class="btn btn-danger" type="submit" id="demo-go" disabled>Reset demo data</button></form>';
  }
  function wireDemo() {
    var f = $('#demo-card');
    if (!f || f.tagName !== 'FORM') return;
    var input = $('#demo-confirm', f), go = $('#demo-go', f);
    input.addEventListener('input', function () { go.disabled = input.value.trim() !== state.who.demo_phrase; });
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      if (go.disabled) return;
      go.disabled = true; go.textContent = 'Backing up and resetting';
      api('POST', '/api/demo/reset', { confirm: input.value }).then(function (r) {
        toast('Demo data reset. ' + plural(r.removed.breeders, 'breeder') + ' removed, backup ' + r.backup.replace('backups/', '') + ' saved.');
        settings();
      }).catch(function (err) { go.textContent = 'Reset demo data'; go.disabled = false; showError(f, err); });
    });
  }

  // ------------------------------------------------------------ email log (plan P3.6)
  var TEMPLATE_NAMES = {
    signin_link: 'Sign-in code and link (retired)', signup_verify: 'New account confirmation', password_reset: 'Password link', invitation: 'Invitation', member_added: 'Added to a kennel', contact_changed: 'Contact details changed', profile_submitted: 'New breeder to approve', approved: 'Approved',
    declined: 'Not approved', suspended: 'Paused', reinstated: 'Active again', listings_live: 'Listings live', expiring_soon: 'Listings ending soon',
    expired: 'Listings ended', draft_reminder: 'Draft reminder', breed_alert: 'Breed alert', listing_refunded: 'Payment refunded', ops_alert: 'Alert to operators',
  };
  function emailStatus(s) {
    if (s === 'sent') return '<span class="pill pill-ok">Sent</span>';
    if (s === 'logged') return '<span class="pill">Test mailbox</span>';
    if (/^skipped/.test(s)) return '<span class="pill pill-warn">Skipped</span><span class="sub">Not on the allowed list</span>';
    if (/^failed/.test(s)) return '<span class="pill pill-alert">Failed</span><span class="sub">' + esc(s) + '</span>';
    return '<span class="pill">' + esc(s) + '</span>';
  }
  function emailScreen() {
    var p = params(), q = p.q || '', f = p.status || '';
    Promise.all([refreshStats(), api('GET', '/api/email-log' + (q ? '?q=' + encodeURIComponent(q) : ''))]).then(function (r) {
      var d = r[1];
      var rows = d.rows.filter(function (m) { return !f || (f === 'failed' ? /^(failed|skipped)/.test(m.status) : m.status === f); });
      var templates = d.rows.map(function (m) { return TEMPLATE_NAMES[m.template] || m.template; }).filter(function (t, i, a) { return a.indexOf(t) === i; }).sort();
      var tabs = [['', 'All'], ['status=failed', 'Failed or skipped'], ['status=sent', 'Sent'], ['status=logged', 'Test mailbox']];
      shell(head('Email log', 'Every email the portal and the jobs sent, newest first, and whether it went. The message itself is not kept, only who it went to and which kind it was.') +
        (d.total > d.rows.length ? '<p class="notice small">Showing the newest ' + d.rows.length.toLocaleString('en-US') + ' of ' + d.total.toLocaleString('en-US') + '. Search by address to reach older mail.</p>' : '') +
        '<form id="email-search" class="btn-row" style="margin:0 0 .8rem" role="search"><label class="sr" for="email-q">Search every email by address, kind or status</label>' +
        '<input id="email-q" type="search" name="q" value="' + esc(q) + '" placeholder="Search all mail by address" style="flex:1 1 16rem;width:auto"><button class="btn btn-sm" type="submit">Search</button>' +
        (q ? '<a class="btn btn-sm btn-quiet" href="#/email">Clear</a>' : '') + '</form>' +
        listPanel({ id: 'mail', find: 'Filter these rows', pick: ['All kinds', templates], tabs: seg('email', f ? 'status=' + f : '', tabs, 'Email status') }));
      $('#email-search').addEventListener('submit', function (e) {
        e.preventDefault(); var v = $('#email-q').value.trim();
        location.hash = '#/email' + (v || f ? '?' + [v ? 'q=' + encodeURIComponent(v) : '', f ? 'status=' + f : ''].filter(Boolean).join('&') : '');
      });
      list($('#mail'), { rows: rows, text: function (m) { return [m.to_addr, m.template, TEMPLATE_NAMES[m.template], m.status].join(' '); },
        pick: function (m) { return TEMPLATE_NAMES[m.template] || m.template; },
        head: sh('at', 'Sent') + sh('to', 'To') + sh('kind', 'Kind') + sh('status', 'Status'),
        sorts: { at: function (m) { return m.id; }, to: function (m) { return m.to_addr; }, kind: function (m) { return TEMPLATE_NAMES[m.template] || m.template; }, status: function (m) { return m.status; } },
        sortFirst: { at: -1 },
        mrow: function (m) {
          return mrow({ name: esc(m.to_addr), side: emailStatus(m.status).replace(/<span class="sub">.*$/, ''),
            sub: esc(when(m.sent_at) + ', ' + (TEMPLATE_NAMES[m.template] || m.template) + (/^(failed|skipped)/.test(m.status) ? ', ' + m.status : '')), title: m.status, acts: '' });
        },
        row: function (m) {
          return '<tr><td class="when">' + esc(when(m.sent_at)) + '</td><td>' + esc(m.to_addr) + '</td><td>' + esc(TEMPLATE_NAMES[m.template] || m.template) + '</td><td>' + emailStatus(m.status) + '</td></tr>';
        },
        emptyTitle: q ? 'No email matches' : 'No email yet', emptyText: q ? 'Try another address.' : 'Sign-in links, approvals and notices are listed here as they go out.' });
    });
  }

  // ------------------------------------------------------------ the people who sign in here
  function peopleScreen() {
    Promise.all([refreshStats(), api('GET', '/api/people')]).then(function (r) {
      var people = r[1];
      shell(head('Sign-ins', 'The people who can sign in to this admin. Owners can do everything. Staff manage listings and photos for breeders and can email breeders, and cannot reach payments, approvals, settings or the mailing list.') +
        '<section class="panel"><div class="table-wrap"><table class="list"><thead><tr><th>Name</th><th>Email</th><th>Role</th><th class="act"><span class="sr">Actions</span></th></tr></thead><tbody>' +
        people.map(function (x) {
          var me = x.email.toLowerCase() === String(state.who.email).toLowerCase();
          return '<tr><td>' + esc(x.name) + (me ? ' <span class="muted small">(you)</span>' : '') + '</td><td>' + esc(x.email) + '</td><td>' +
            '<select data-role="' + esc(x.email) + '" aria-label="Role for ' + esc(x.name) + '"' + (me ? ' disabled' : '') + '><option value="owner"' + (x.role === 'owner' ? ' selected' : '') + '>Owner</option><option value="staff"' + (x.role === 'staff' ? ' selected' : '') + '>Staff</option></select></td>' +
            '<td class="act">' + (me ? '' : '<button class="btn btn-sm btn-quiet" data-remove-person="' + esc(x.email) + '">Remove</button>') + '</td>' +
            mcell(mrow({ name: esc(x.name) + (me ? ' <span class="muted small">(you)</span>' : ''), sub: esc(x.email),
              acts: '<select data-role="' + esc(x.email) + '" aria-label="Role for ' + esc(x.name) + '"' + (me ? ' disabled' : '') + '><option value="owner"' + (x.role === 'owner' ? ' selected' : '') + '>Owner</option><option value="staff"' + (x.role === 'staff' ? ' selected' : '') + '>Staff</option></select>' +
                (me ? '' : '<button class="btn btn-sm" data-remove-person="' + esc(x.email) + '">Remove</button>') }));
        }).join('') + '</tbody></table></div></section>' +
        '<section class="card"><h2>Add a person</h2>' +
        '<form id="person-form" class="person-form" novalidate><div class="field"><label for="pf-name">Name</label><input id="pf-name" type="text" maxlength="120"></div>' +
        '<div class="field"><label for="pf-email">Email address</label><input id="pf-email" type="email" maxlength="200"></div>' +
        '<div class="field"><label for="pf-role">Role</label><select id="pf-role"><option value="staff">Staff</option><option value="owner">Owner</option></select></div>' +
        '<button class="btn btn-primary" type="submit">Add</button></form>' +
        '<p class="small muted">Adding someone here lets the admin accept them. Their address also has to be added to the Cloudflare Access policy for this admin, or Cloudflare never sends them a sign-in code.</p></section>');
      $('#person-form').addEventListener('submit', function (e) {
        e.preventDefault();
        api('POST', '/api/people', { name: $('#pf-name').value, email: $('#pf-email').value, role: $('#pf-role').value })
          .then(function () { toast('Added. Now add them to the Access policy'); peopleScreen(); }).catch(function (err) { showError($('#person-form'), err); });
      });
      $$('[data-role]').forEach(function (sel) {
        sel.addEventListener('change', function () {
          api('PUT', '/api/people/' + encodeURIComponent(sel.dataset.role), { role: sel.value }).then(function () { toast('Role changed'); peopleScreen(); })
            .catch(function (err) { toast(err.message); peopleScreen(); });
        });
      });
      $$('[data-remove-person]').forEach(function (b) {
        b.addEventListener('click', function () {
          if (!pcConfirm(b, 'Remove ' + b.dataset.removePerson + '? They will no longer be able to sign in here. Take them off the Access policy too.', { yes: 'Remove', danger: true })) return;
          api('DELETE', '/api/people/' + encodeURIComponent(b.dataset.removePerson)).then(function () { toast('Removed'); peopleScreen(); }).catch(function (err) { toast(err.message); });
        });
      });
    });
  }

  // ------------------------------------------------------------ mailing list (migrations/0011)
  var SOURCE_NAMES = { site: 'Site sign-up', import: 'Imported', admin: 'Added here' };
  // The rows of a CSV file as arrays of cells, read the same way as csvRows in lib/subscribers.js.
  function csvCells(text) {
    var rows = [], row = [], cell = '', q = false;
    for (var i = 0; i < text.length; i += 1) {
      var ch = text[i];
      if (q) { if (ch === '"' && text[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') q = false; else cell += ch; }
      else if (ch === '"') q = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i += 1;
        row.push(cell); cell = '';
        if (row.some(function (c) { return c.trim(); })) rows.push(row);
        row = [];
      } else cell += ch;
    }
    row.push(cell);
    if (row.some(function (c) { return c.trim(); })) rows.push(row);
    return rows;
  }
  // Send a file in parts of 400 rows, each with the file's first row ahead of it, so every request
  // stays inside the free plan's CPU, and add up the counts each part answers.
  // The list the file goes into (migrations/0109) is { list_id } or { new_list }. A new list is made by the first part,
  // and the parts after it name the list that part answered with.
  function importParts(cells, progress, into) {
    if (!cells.length) return Promise.reject(new Error('That file is empty.'));
    var head = cells[0], body = cells.slice(1), size = 400, total = null, i = 0;
    function add(a, b) {
      Object.keys(b).forEach(function (k) {
        if (k === 'added') add(a.added, b.added);
        else if (typeof b[k] === 'number') a[k] = (a[k] || 0) + b[k];
        else if (b[k] != null) a[k] = b[k];
      });
    }
    function next() {
      var req = { cells: [head].concat(body.slice(i, i + size)), part: Math.floor(i / size), batch: total ? total.batch : null };
      if (total && total.list) req.list_id = total.list.id; else Object.keys(into || {}).forEach(function (k) { req[k] = into[k]; });
      return api('POST', '/api/subscribers/import', req).then(function (o) {
        if (!total) total = { added: { subscribed: 0, unsubscribed: 0, contact: 0 } };
        add(total, o);
        i += size;
        progress(Math.min(i, body.length), body.length);
        return i < body.length ? next() : total;
      });
    }
    return next();
  }
  /* Named mailing lists (migrations/0109, Alex 2026-12-09). The people below are one list at a time, the family list
     unless another is chosen (?list=), or every list. ?move=1 turns the ticks into who to move, so they never mix
     with the people ticked for an email. */
  var FAMILY = 'family';
  function listOptions(lists, on, extra) {
    return lists.map(function (l) { return '<option value="' + esc(l.id) + '"' + (l.id === on ? ' selected' : '') + '>' + esc(l.name) + '</option>'; }).join('') + (extra || '');
  }
  function listName(lists, id) { var l = lists.filter(function (x) { return x.id === id; })[0]; return l ? l.name : 'Family mailing list'; }
  // A list chosen from a select that also offers a new one: { list_id } or { new_list }, or an Error when the name is blank.
  function listChoice(sel, input) {
    if (sel.value !== 'new') return { list_id: sel.value };
    var n = input.value.replace(/\s+/g, ' ').trim();
    if (!n) throw new Error('Name the new list.');
    return { new_list: n };
  }
  function listScreen() {
    if (state.who.role !== 'owner') { staffMailScreen(); return; }
    var p = params(), st = p.status === 'unsubscribed' || p.status === 'contact' ? p.status : '';
    var show = p.show === '1000' || p.show === 'all' ? p.show : '';
    var lst = p.list && /^[\w-]{1,40}$/.test(p.list) && p.list !== FAMILY ? p.list : '', moving = p.move === '1';
    var query = function (s, w, l, mv) {
      l = l === undefined ? lst : l; mv = mv === undefined ? moving : mv;
      return [s ? 'status=' + s : '', w ? 'show=' + w : '', l ? 'list=' + encodeURIComponent(l) : '', mv ? 'move=1' : ''].filter(Boolean).join('&');
    };
    Promise.all([refreshStats(), api('GET', '/api/subscribers?' + query(st, show, lst, false)), api('GET', '/api/campaigns'), api('GET', '/api/breeders?status=approved')]).then(function (r) {
      var m = mailTarget(p, r[2].campaigns, true);
      return api('GET', '/api/breeder-emails' + (m.bid ? '?breeder=' + encodeURIComponent(m.bid) : '')).then(function (b) { r.push(b); r.push(m); return r; });
    }).then(function (r) {
      var cmp = r[2], gone = st === 'unsubscribed', m = r[5];
      cmp.open = m.edit && m.to === 'list' ? m.edit : null;
      var d = r[1], n = function (status, source) { return d.counts.filter(function (c) { return c.status === status && (!source || c.source === source); }).reduce(function (a, c) { return a + c.n; }, 0); };
      var lists = d.lists, cur = d.list, all = cur === 'all', num = function (x) { return Number(x).toLocaleString('en-US'); };
      var newOpt = '<option value="new">A new list…</option>';
      var batchName = function (b) {
        return 'Everyone from the import of ' + when(b.at) + ' (' + plural(b.n, 'person', 'people') + ', ' + (b.lists > 1 ? 'on more than one list' : 'on ' + listName(lists, b.list_id)) + ')';
      };
      shell(head('Mailing list', 'People who asked for Puppy Connection emails, and emails to breeders. Write an email below, choose who it goes to, send yourself a test, then send it.',
        '<a class="btn btn-sm" href="/api/subscribers.csv' + (all ? '?list=all' : cur !== FAMILY ? '?list=' + encodeURIComponent(cur) : '') + '" download>Download CSV</a>') +
        '<div class="stats">' +
        '<div class="stat"><b>' + n('subscribed').toLocaleString('en-US') + '</b><span>On the list</span></div>' +
        '<div class="stat"><b>' + n('contact').toLocaleString('en-US') + '</b><span>Never subscribed, get no list email</span></div>' +
        '<div class="stat"><b>' + n('unsubscribed').toLocaleString('en-US') + '</b><span>Unsubscribed</span></div>' +
        '<div class="stat"><b>' + n('subscribed', 'site').toLocaleString('en-US') + '</b><span>Signed up on the site</span></div></div>' +
        mailCard({ owner: true, c: cmp, b: r[4], kennels: r[3], m: m, rows: cmp.campaigns }) +
        '<div class="cols">' +
        '<section class="card" id="import-card"><h2>Import a list</h2><p class="small muted">A CSV with an email column, such as the Wix contacts export. Anyone who unsubscribed stays off the list.</p>' +
        '<form id="import-form" novalidate><div class="field"><label for="import-file">CSV file</label><input id="import-file" type="file" accept=".csv,text/csv"></div>' +
        '<div class="field"><label for="import-list">Add them to</label><select id="import-list">' + listOptions(lists, FAMILY, newOpt) + '</select>' +
          '<div class="hint">Anyone already here stays on their own list. Use Move to change that.</div></div>' +
        '<div class="field" id="import-new-f" hidden><label for="import-new">Name of the new list</label><input id="import-new" type="text" maxlength="60" placeholder="Breeder prospects"></div>' +
        '<button class="btn btn-primary" type="submit">Import</button></form><div id="import-result"></div></section>' +
        '<section class="card" id="add-card"><h2>Add one person</h2><p class="small muted">Only add someone who asked to be on the list.</p>' +
        '<form id="sub-form" novalidate><div class="field"><label for="sub-name">Name <span class="muted">(optional)</span></label><input id="sub-name" type="text" maxlength="120"></div>' +
        '<div class="field"><label for="sub-email">Email address</label><input id="sub-email" type="email" maxlength="200" required></div>' +
        '<button class="btn btn-primary" type="submit">Add</button></form></section></div>' +
        '<section class="card" id="move-card"><h2>Move people to another list</h2>' +
          '<p class="small muted">Moving changes only the list. Each person stays subscribed or unsubscribed as they were, and keeps the same unsubscribe link.</p>' +
          '<form id="move-form" novalidate><div class="cols">' +
          '<div class="field"><label for="move-what">Who to move</label><select id="move-what">' +
            '<option value="ticked"' + (moving ? ' selected' : '') + '>The people ticked below</option>' +
            d.batches.map(function (b) { return '<option value="' + esc(b.batch) + '">' + esc(batchName(b)) + '</option>'; }).join('') + '</select>' +
            '<div class="hint" id="move-hint">' + (moving ? 'Tick people in the list below. <span id="move-n">0</span> ticked.' : 'To tick people, choose Tick people to move.') + '</div></div>' +
          '<div class="field"><label for="move-to">Move them to</label><select id="move-to">' + listOptions(lists, lists.length > 1 && lists[1] ? lists[1].id : FAMILY, newOpt) + '</select></div></div>' +
          '<div class="field" id="move-new-f" hidden><label for="move-new">Name of the new list</label><input id="move-new" type="text" maxlength="60" placeholder="Breeder prospects"></div>' +
          '<div class="btn-row"><button class="btn btn-primary" type="submit" id="move-go">Move</button>' +
            '<a class="btn" href="#/list' + (query(st, show, lst, !moving) ? '?' + query(st, show, lst, !moving) : '') + '">' + (moving ? 'Done moving' : 'Tick people to move') + '</a>' +
            (moving ? '<button class="btn btn-quiet" type="button" id="move-all">Tick everyone on this page</button>' : '') + '</div></form></section>' +
        listPanel({ id: 'subs', find: 'Filter by name or email', pick: ['Joined from', ['Site sign-up', 'Imported', 'Added here']],
          tabs: '<label class="sr" for="subs-list">Which list</label><select id="subs-list">' + listOptions(lists, cur, '<option value="all"' + (all ? ' selected' : '') + '>All lists</option>') + '</select>' +
            seg('list', query(st, show), [[query('', show), 'On the list'], [query('contact', show), 'Never subscribed'], [query('unsubscribed', show), 'Unsubscribed']], 'Who to show') +
            '<label class="sr" for="subs-show">How many to show</label><select id="subs-show" data-show>' +
            [['', 'Newest 200'], ['1000', 'Newest 1,000'], ['all', 'Everyone']].map(function (o) { return '<option value="' + o[0] + '"' + (o[0] === show ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>' +
            (d.rows.length < n(st || 'subscribed') ? '<span class="small muted" data-shown-note>Showing the newest ' + d.rows.length.toLocaleString('en-US') + ' of ' + n(st || 'subscribed').toLocaleString('en-US') + '. The filter searches only these.</span>' : '') }));
      $('#subs-show').addEventListener('change', function () { location.hash = '#/list' + (query(st, this.value) ? '?' + query(st, this.value) : ''); });
      $('#subs-list').addEventListener('change', function () { var v = this.value === FAMILY ? '' : this.value; location.hash = '#/list' + (query(st, show, v) ? '?' + query(st, show, v) : ''); });
      // Ticks are for the email open above, or for a move while moving. An email's ticks count only people on its list.
      var draft = campaignDraft(cmp), picks = {}, picking = !!draft && !gone && !moving, moves = {};
      var tickable = function (s) { return moving || (picking && s.list_id === draft.list_id); };
      // Ticking people belongs to a list email, so a breeder email shows the list without ticks.
      (draft && draft.picked || []).forEach(function (x) { picks[x] = true; });
      var ticking = picking || moving;
      list($('#subs'), { rows: d.rows, text: function (s) { return [s.email, s.name].join(' '); }, pick: function (s) { return SOURCE_NAMES[s.source]; },
        head: (ticking ? '<th class="act"><span class="sr">' + (moving ? 'Tick to move' : 'Tick for the email') + '</span></th>' : '') + sh('email', 'Email') + sh('name', 'Name') +
          (all ? sh('list', 'List', 'hide-sm') : '') + sh('source', 'Joined from', 'hide-sm') + sh('at', gone ? 'Unsubscribed' : st ? 'Added' : 'Joined', 'hide-sm') + (gone ? '' : '<th class="act"><span class="sr">Actions</span></th>'),
        sorts: { email: function (s) { return s.email; }, name: function (s) { return s.name; }, list: function (s) { return listName(lists, s.list_id); }, source: function (s) { return SOURCE_NAMES[s.source]; }, at: function (s) { return gone ? s.unsubscribed_at : s.created_at; } },
        sortFirst: { at: -1 },
        mrow: ticking ? null : function (s) {
          return mrow({ name: esc(s.email), sub: esc([s.name, all ? listName(lists, s.list_id) : '', SOURCE_NAMES[s.source], day(gone ? s.unsubscribed_at : s.created_at)].filter(Boolean).join(', ')),
            acts: gone ? '' : '<button class="btn btn-sm" data-unsub="' + esc(s.id) + '" data-email="' + esc(s.email) + '">Unsubscribe</button>' });
        },
        row: function (s) {
          var box = !tickable(s) ? '' : moving
            ? '<input type="checkbox" data-move-sub="' + esc(s.id) + '"' + (moves[s.id] ? ' checked' : '') + ' aria-label="Tick ' + esc(s.email) + ' to move">'
            : '<input type="checkbox" data-pick-sub="' + esc(s.id) + '"' + (picks[s.id] ? ' checked' : '') + ' aria-label="Tick ' + esc(s.email) + ' for the email">';
          return '<tr>' + (ticking ? '<td class="act">' + box + '</td>' : '') +
            '<td>' + esc(s.email) + '</td><td>' + esc(s.name || '') + '</td>' + (all ? '<td class="hide-sm">' + esc(listName(lists, s.list_id)) + '</td>' : '') +
            '<td class="hide-sm">' + esc(SOURCE_NAMES[s.source]) + '</td><td class="when hide-sm">' + esc(day(gone ? s.unsubscribed_at : s.created_at)) + '</td>' +
            (gone ? '' : '<td class="act"><button class="btn btn-sm btn-quiet" data-unsub="' + esc(s.id) + '" data-email="' + esc(s.email) + '">Unsubscribe</button></td>') + '</tr>';
        },
        wire: function (box) {
          $$('[data-move-sub]', box).forEach(function (cb) {
            cb.addEventListener('change', function () { if (cb.checked) moves[cb.dataset.moveSub] = true; else delete moves[cb.dataset.moveSub]; setMoves(); });
          });
          $$('[data-pick-sub]', box).forEach(function (cb) {
            cb.addEventListener('change', function () {
              var body = cb.checked ? { add: [cb.dataset.pickSub] } : { remove: [cb.dataset.pickSub] };
              api('PUT', '/api/campaigns/' + draft.id + '/picks', body).then(function (r) { if (cb.checked) picks[cb.dataset.pickSub] = true; else delete picks[cb.dataset.pickSub]; setPicked(r.selected); })
                .catch(function (err) { cb.checked = !cb.checked; toast(err.message); });
            });
          });
          $$('[data-unsub]', box).forEach(function (b) {
            b.addEventListener('click', function () {
              if (!pcConfirm(b, 'Unsubscribe ' + b.dataset.email + '? They will stay off the list unless they sign up again themselves.', { yes: 'Unsubscribe', danger: true })) return;
              api('POST', '/api/subscribers/' + b.dataset.unsub + '/unsubscribe', {}).then(function () { toast('Unsubscribed'); listScreen(); });
            });
          });
        },
        emptyTitle: gone ? 'Nobody has unsubscribed' : st ? 'No contacts outside the list' : 'Nobody on the list yet', emptyText: st ? '' : 'Import the Wix list, or wait for sign-ups from the site.' });
      wireMail({ owner: true, c: cmp, b: r[4], m: m });
      // Moving people between lists.
      function setMoves() { var el = $('#move-n'); if (el) el.textContent = num(Object.keys(moves).length); }
      function newField(sel, f) { var go = function () { f.hidden = sel.value !== 'new'; }; sel.addEventListener('change', go); go(); }
      newField($('#move-to'), $('#move-new-f'));
      newField($('#import-list'), $('#import-new-f'));
      var mvAll = $('#move-all');
      if (mvAll) mvAll.addEventListener('click', function () {
        var boxes = $$('#subs [data-move-sub]').filter(function (b) { return !b.checked && b.offsetParent !== null; });
        boxes.forEach(function (b) { b.checked = true; moves[b.dataset.moveSub] = true; });
        setMoves();
      });
      $('#move-form').addEventListener('submit', function (e) {
        e.preventDefault();
        var mf = $('#move-form'), what = $('#move-what').value, body;
        try { body = listChoice($('#move-to'), $('#move-new')); } catch (err) { showError(mf, err); return; }
        var count, label;
        if (what === 'ticked') {
          body.ids = Object.keys(moves);
          if (!body.ids.length) { showError(mf, new Error(moving ? 'Tick the people to move in the list below.' : 'Choose Tick people to move, then tick them in the list below, or choose an import.')); return; }
          count = body.ids.length; label = plural(count, 'person', 'people');
        } else {
          body.batch = what;
          var b = d.batches.filter(function (x) { return x.batch === what; })[0];
          count = b ? b.n : 0; label = 'everyone from the import of ' + (b ? when(b.at) : '') + ', ' + plural(count, 'person', 'people');
        }
        var to = body.new_list ? 'a new list called ' + body.new_list : listName(lists, body.list_id);
        if (!pcConfirm($('#move-go'), 'Move ' + label + ' to ' + to + '? Only their list changes.', { yes: 'Move' })) return;
        api('POST', '/api/subscribers/move', body).then(function (o) {
          toast(plural(o.moved, 'person', 'people') + ' moved to ' + o.list.name);
          var v = o.list.id === FAMILY ? '' : o.list.id;
          var h = '#/list' + (query(st, show, v, false) ? '?' + query(st, show, v, false) : '');
          if (location.hash === h) listScreen(); else location.hash = h;
        }).catch(function (err) { showError(mf, err); });
      });
      // The count beside Selected people and the send button follow every tick.
      function setPicked(n) {
        draft.audiences.selected = n;
        var lab = $('#aud-selected-n'); if (lab) lab.textContent = n.toLocaleString('en-US');
        var on = $('input[name="camp-audience"]:checked'), sb = $('#camp-send');
        if (sb && on && on.value === 'selected') sb.textContent = sendLabel(cmp, 'selected');
      }
      var ps = $('#pick-shown'), pc = $('#pick-clear');
      if (ps) ps.addEventListener('click', function () {
        var boxes = $$('#subs [data-pick-sub]').filter(function (b) { return !b.checked && b.offsetParent !== null; });
        if (!boxes.length) { toast(picking ? 'Everyone shown is already ticked' : 'Open On the list or Never subscribed to tick people'); return; }
        api('PUT', '/api/campaigns/' + draft.id + '/picks', { add: boxes.map(function (b) { return b.dataset.pickSub; }) })
          .then(function (r) { boxes.forEach(function (b) { b.checked = true; picks[b.dataset.pickSub] = true; }); setPicked(r.selected); toast(plural(boxes.length, 'person', 'people') + ' ticked'); })
          .catch(function (err) { toast(err.message); });
      });
      if (pc) pc.addEventListener('click', function () {
        api('PUT', '/api/campaigns/' + draft.id + '/picks', { clear: true })
          .then(function (r) { picks = {}; $$('#subs [data-pick-sub]').forEach(function (b) { b.checked = false; }); setPicked(r.selected); toast('Ticks cleared'); })
          .catch(function (err) { toast(err.message); });
      });
      $('#sub-form').addEventListener('submit', function (e) {
        e.preventDefault();
        api('POST', '/api/subscribers', { name: $('#sub-name').value, email: $('#sub-email').value }).then(function () { toast('Added'); listScreen(); })
          .catch(function (err) { showError($('#sub-form'), err); });
      });
      $('#import-form').addEventListener('submit', function (e) {
        e.preventDefault();
        var f = $('#import-file').files[0];
        if (!f) { showError($('#import-form'), new Error('Choose a CSV file first.')); return; }
        var btn = $('#import-form button[type=submit]');
        btn.disabled = true;
        var into;
        try { into = listChoice($('#import-list'), $('#import-new')); } catch (err) { btn.disabled = false; showError($('#import-form'), err); return; }
        f.text().then(function (text) { return importParts(csvCells(text.replace(/^﻿/, '')), function (done, all) { btn.textContent = 'Importing ' + done + ' of ' + all + '…'; }, into); }).then(function (o) {
          toast('Imported');
          listScreen();
          setTimeout(function () {
            var box = $('#import-result'), a = o.added;
            if (box) box.innerHTML = '<p class="notice small">' + plural(a.subscribed, 'new subscriber', 'new subscribers') + ' joined ' + esc(o.list ? o.list.name : 'the list') + '. ' +
              (o.other_list ? o.other_list + ' were already on another list and stayed there. ' : '') +
              (a.contact ? plural(a.contact, 'contact', 'contacts') + ' who never subscribed were kept, with no list email. ' : '') +
              (a.unsubscribed ? a.unsubscribed + ' who had unsubscribed were kept off. ' : '') +
              (o.already ? o.already + ' were already here and left as they were. ' : '') +
              (o.joined ? o.joined + ' contacts had since subscribed and joined. ' : '') +
              (o.unsubscribed_now ? o.unsubscribed_now + ' had since unsubscribed and were taken off. ' : '') +
              (o.kept_unsubscribed ? o.kept_unsubscribed + ' had unsubscribed here and stayed off. ' : '') +
              (o.invalid ? o.invalid + ' did not look like email addresses and were skipped. ' : '') +
              (o.no_address ? o.no_address + ' rows had no email address. ' : '') +
              (o.duplicates_in_file ? o.duplicates_in_file + ' appeared more than once in the file. ' : '') +
              (o.status_column ? 'States read from the "' + esc(o.status_column) + '" column.' : 'The file had no status column, so every address was taken as a subscriber.') + '</p>';
          }, 400);
        }).catch(function (err) { btn.disabled = false; btn.textContent = 'Import'; showError($('#import-form'), err); });
      });
    });
  }

  /* Sending to the list (lib/campaigns.js). A draft is written here, a test goes to the owner's
     own address, and the send asks for the number of people to confirm it. */
  var CAMPAIGN_STATUS = { draft: 'Draft', sending: 'Sending', sent: 'Sent' };
  /* Launch workplan C5. Each send goes to subscribers only, or to every contact who has not
     unsubscribed, with the count for each shown before anything is sent. */
  var AUDIENCE_NAMES = { subscribers: 'Subscribers', all: 'All contacts', selected: 'Selected people' };
  // A sent breeder email (migrations/0108) shows in the list's history as Breeders or the kennel it went to.
  AUDIENCE_NAMES.breeders = 'Breeders';
  // A list email to a list other than the family list (migrations/0109) names its list.
  function audienceName(x) {
    if (x.audience === 'breeder') return x.kennel || 'One kennel';
    var a = AUDIENCE_NAMES[x.audience] || 'Subscribers';
    return x.list_id && x.list_id !== 'family' && mailKind(x.audience) === 'list' ? (x.list_name || 'Another list') + ', ' + a.toLowerCase() : a;
  }
  // The list email open in the editor, chosen by mailTarget, or none when a breeder email or a new one is open.
  function campaignDraft(c) { return c.open || null; }
  // The list a list email goes to: its draft's, or for a new email the list chosen in the editor, the family list by default.
  var mailNewList = 'family';
  function mailList(c) { var d = campaignDraft(c); return d ? d.list_id || 'family' : mailNewList; }
  function audienceCounts(c) {
    var by = c.by_list || {}, a = by[mailList(c)] || c.audiences || { subscribers: c.subscribed, all: c.subscribed }, d = campaignDraft(c);
    return { subscribers: a.subscribers, all: a.all, selected: d && d.audiences ? d.audiences.selected : 0 };
  }
  function sendLabel(c, a) { var n = audienceCounts(c)[a]; return 'Send to ' + n.toLocaleString('en-US') + ' ' + (n === 1 ? 'person' : 'people'); }
  /* The editor and its preview, shared by list emails and breeder emails (migrations/0108). o.hint is the line under
     the email, already escaped, o.noName names the second preview person, and o.gets is the line under the preview. */
  function campaignComposer(edit, o) {
    return '<div class="camp-grid"><div class="camp-write">' +
      '<div class="field"><label for="camp-subject">Subject</label><input id="camp-subject" type="text" maxlength="150" value="' + esc(edit ? edit.subject : '') + '"></div>' +
      '<div class="field"><label for="camp-body">Email</label>' +
      '<div class="btn-row camp-tools"><button class="btn btn-sm" type="button" id="camp-pic">Add a picture</button><button class="btn btn-sm" type="button" id="camp-name">Add first name</button>' +
      '<input id="camp-pic-file" type="file" accept="image/*" hidden></div>' +
      '<div id="camp-pic-form" class="camp-pic-form" hidden><img id="camp-pic-img" alt=""><div class="field"><label for="camp-pic-alt">What the picture shows</label>' +
      '<input id="camp-pic-alt" type="text" maxlength="200" placeholder="Two Goldendoodle puppies on a blanket"><div class="hint">Read aloud to people who cannot see pictures, and shown when an email app holds pictures back.</div></div>' +
      '<div class="btn-row"><button class="btn btn-sm btn-primary" type="button" id="camp-pic-put">Put it in the email</button><button class="btn btn-sm btn-quiet" type="button" id="camp-pic-cancel">Cancel</button></div></div>' +
      '<textarea id="camp-body" style="min-height:260px">' + esc(edit ? edit.body : '') + '</textarea>' +
      '<div class="hint">' + o.hint + '</div></div></div>' +
      '<div class="camp-look" id="camp-look"><div class="camp-look-bar"><span class="camp-look-title">Preview</span>' +
      '<div class="seg" role="group" aria-label="Preview width"><button type="button" class="on" data-look-w="phone" aria-pressed="true">Phone</button><button type="button" data-look-w="desktop" aria-pressed="false">Desktop</button></div>' +
      '<div class="seg" role="group" aria-label="Show the email as it reaches" id="camp-look-who" hidden><button type="button" class="on" data-look-n="Jordan Lee" aria-pressed="true">As Jordan Lee</button><button type="button" data-look-n="" aria-pressed="false">' + esc(o.noName) + '</button></div></div>' +
      '<p class="small muted camp-look-subj" id="camp-look-subj"></p><p class="notice notice-alert small" id="camp-look-warn" hidden></p>' +
      '<div class="camp-frame" id="camp-frame"><iframe id="camp-iframe" title="Preview of the email" sandbox="allow-same-origin"></iframe></div>' +
      '<p class="hint" id="camp-look-hint">' + esc(o.gets) + '</p></div>' +
      // o.after is Send to and the buttons. From 1,100px they sit under the email in the left column, and on a
      // narrower screen they come after the preview (portal.css).
      (o.after ? '<div class="camp-send">' + o.after + '</div>' : '') + '</div>';
  }
  /* The list email editor (Alex, 2026-11-05). A picture is drawn as a JPEG up to 1200 px wide on the
     email's cream, because Outlook for Windows shows no WebP and a transparent PNG would turn black,
     then stored and named in the email by a line of its own. The preview beside the editor is the
     admin running the same renderer a send runs, redrawn a moment after each change. */
  var EMAIL_PIC_EDGE = 1200;
  function emailPicture(file) {
    return decodeImage(file).then(function (src) {
      var k = Math.min(1, EMAIL_PIC_EDGE / src.width), cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(src.width * k)); cv.height = Math.max(1, Math.round(src.height * k));
      var g = cv.getContext('2d'); g.fillStyle = '#f5f2ea'; g.fillRect(0, 0, cv.width, cv.height);
      g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, cv.width, cv.height);
      if (src.close) src.close();
      return new Promise(function (ok) { cv.toBlob(function (b) { ok(b || file); }, 'image/jpeg', 0.85); });
    }).catch(function () { return file; });
  }
  function insertBlock(ta, line) {
    var v = ta.value, at = ta.selectionStart == null ? v.length : ta.selectionStart;
    var before = v.slice(0, at).replace(/\s+$/, ''), after = v.slice(at).replace(/^\s+/, '');
    ta.value = (before ? before + '\n\n' : '') + line + (after ? '\n\n' + after : '');
    var pos = (before ? before.length + 2 : 0) + line.length;
    ta.focus(); ta.setSelectionRange(pos, pos);
  }
  function wirePreview(f, extra) {
    var look = { w: 'phone', n: 'Jordan Lee' }, seq = 0, timer = null;
    extra = extra || {};
    var gets = extra.gets || 'Drawn the way the list gets it.';
    var fallback = extra.fallback || 'or as the fallback word for someone on the list with no name stored.';
    var frame = $('#camp-frame'), ifr = $('#camp-iframe');
    var DEVICE = { phone: 375, desktop: 700 };
    function fit() {
      frame.dataset.width = look.w;
      var dw = DEVICE[look.w], cw = frame.clientWidth || dw, k = Math.min(1, cw / dw);
      ifr.style.width = dw + 'px'; ifr.style.height = '0px';
      var doc = ifr.contentDocument, h = doc && doc.documentElement ? doc.documentElement.scrollHeight : 600;
      ifr.style.height = h + 'px';
      ifr.style.transform = k < 1 ? 'scale(' + k + ')' : '';
      frame.style.height = Math.ceil(h * k) + 'px';
    }
    function draw() {
      var mine = ++seq;
      api('POST', '/api/campaign-preview', { subject: $('#camp-subject').value, body: $('#camp-body').value, name: look.n, kind: extra.kind, kennel: extra.kennel }).then(function (r) {
        if (mine !== seq) return;
        $('#camp-look-subj').textContent = 'Subject: ' + r.subject;
        // The person choice only matters while the email says {first name}.
        var named = /\{\s*first name/i.test($('#camp-subject').value + ' ' + $('#camp-body').value);
        $('#camp-look-who').hidden = !named;
        $('#camp-look-hint').textContent = named ? gets + ' {first name} shows as Jordan for a made-up person, ' + fallback : gets;
        var warn = $('#camp-look-warn');
        warn.hidden = !r.unknown.length;
        warn.textContent = r.unknown.length ? r.unknown.join(', ') + ' cannot be filled in. Use {first name}, or take the braces out. The email cannot be sent until then.' : '';
        // The same email at another width does not reload the frame, so it is only fitted again.
        if (ifr.srcdoc === r.html) fit(); else { ifr.style.width = DEVICE[look.w] + 'px'; ifr.srcdoc = r.html; }
      }).catch(function () {});
    }
    function later() { clearTimeout(timer); timer = setTimeout(draw, 350); }
    ifr.addEventListener('load', function () {
      fit();
      var doc = ifr.contentDocument;
      if (doc) Array.prototype.forEach.call(doc.images, function (im) { if (!im.complete) im.addEventListener('load', fit); });
    });
    window.addEventListener('resize', fit);
    $('#camp-subject').addEventListener('input', later);
    $('#camp-body').addEventListener('input', later);
    function pick(attr, set) {
      Array.prototype.forEach.call(f.querySelectorAll('[' + attr + ']'), function (b) {
        b.addEventListener('click', function () {
          set(b);
          Array.prototype.forEach.call(f.querySelectorAll('[' + attr + ']'), function (x) { x.setAttribute('aria-pressed', String(x === b)); x.classList.toggle('on', x === b); });
          draw();
        });
      });
    }
    pick('data-look-w', function (b) { look.w = b.dataset.lookW; });
    pick('data-look-n', function (b) { look.n = b.dataset.lookN; });
    draw();
    return draw;
  }
  function wirePictures(f, redraw) {
    var ta = $('#camp-body'), pf = $('#camp-pic-form'), input = $('#camp-pic-file'), btn = $('#camp-pic'), alt = $('#camp-pic-alt'), held = null;
    function close() { pf.hidden = true; held = null; alt.value = ''; btn.disabled = false; $('#camp-pic-img').removeAttribute('src'); }
    btn.addEventListener('click', function () { input.click(); });
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      input.value = '';
      if (!file) return;
      btn.disabled = true; btn.textContent = 'Adding the picture...';
      emailPicture(file).then(function (blob) { return rawApi('POST', '/api/email-pictures', blob); }).then(function (r) {
        held = r; btn.textContent = 'Add a picture';
        $('#camp-pic-img').src = r.url;
        pf.hidden = false; alt.focus();
      }).catch(function (err) { btn.disabled = false; btn.textContent = 'Add a picture'; showError(ta.parentNode, err); });
    });
    $('#camp-pic-put').addEventListener('click', function () {
      var words = alt.value.replace(/[{}\n]/g, ' ').replace(/\s+/g, ' ').trim();
      if (!words) { showError(ta.parentNode, new Error('Say what the picture shows first.')); alt.focus(); return; }
      insertBlock(ta, '{picture ' + held.id + ': ' + words + '}');
      close(); redraw();
    });
    $('#camp-pic-cancel').addEventListener('click', close);
    $('#camp-name').addEventListener('click', function () {
      var v = ta.value, at = ta.selectionStart == null ? v.length : ta.selectionStart, end = ta.selectionEnd == null ? at : ta.selectionEnd;
      ta.value = v.slice(0, at) + '{first name}' + v.slice(end);
      ta.focus(); ta.setSelectionRange(at + 12, at + 12); redraw();
    });
  }
  /* Alex, 2026-12-07. Every email is written on the Mailing list. It goes to subscribers, every approved breeder or one
     kennel, and staff use the screen for breeders alone, because the subscriber list stays with the owners. ?draft=id
     opens a draft, ?draft=new starts one, ?breeder= opens that kennel's draft or starts one to it, and with none named
     the draft edited last opens. */
  function mailKind(a) { return a === 'breeders' || a === 'breeder' ? a : 'list'; }
  // What was typed in a new email before its audience changed, put back after the screen is drawn again.
  var mailHeld = null;
  function mailTarget(p, rows, owner) {
    var drafts = rows.filter(function (x) { return x.status === 'draft' && (owner || mailKind(x.audience) !== 'list'); });
    var edit = null;
    if (p.draft && p.draft !== 'new') edit = drafts.filter(function (x) { return x.id === p.draft; })[0] || null;
    else if (p.breeder && p.draft !== 'new') edit = drafts.filter(function (x) { return x.audience === 'breeder' && x.breeder_id === p.breeder; })[0] || null;
    else if (!p.draft) edit = drafts.slice().sort(function (a, b) { return a.updated_at < b.updated_at ? 1 : -1; })[0] || null;
    var to = edit ? mailKind(edit.audience) : p.breeder || p.to === 'breeder' ? 'breeder' : p.to === 'breeders' || !owner ? 'breeders' : 'list';
    var bid = edit ? (edit.audience === 'breeder' ? edit.breeder_id || '' : '') : to === 'breeder' ? p.breeder || '' : '';
    return { edit: edit, to: to, bid: bid };
  }
  function mailHere(parts) {
    var p = params(), keep = ['status', 'show', 'list'].filter(function (x) { return p[x]; }).map(function (x) { return x + '=' + encodeURIComponent(p[x]); });
    keep = keep.concat(parts);
    return '#/list' + (keep.length ? '?' + keep.join('&') : '');
  }
  function mailCard(o) {
    var m = o.m, edit = m.edit, to = m.to, b = o.b, k = to === 'breeder' ? b.kennel : null, c = o.c, bk = to !== 'list';
    var reach = b.reach, all = b.reach_all || b.reach, num = function (x) { return Number(x).toLocaleString('en-US'); };
    var cnt = c ? audienceCounts(c) : null;
    var radio = function (v, label, on) { return '<label class="check"><input type="radio" name="camp-audience" value="' + v + '"' + (on ? ' checked' : '') + '> ' + label + '</label>'; };
    var kennels = o.kennels.slice();
    if (k && !kennels.some(function (x) { return x.id === k.id; })) kennels.push({ id: k.id, business_name: k.name, status: k.status });
    kennels.sort(function (a, z) { return String(a.business_name || '').localeCompare(String(z.business_name || '')); });
    var who = to === 'breeder' ? (k ? 'the people who sign in for ' + k.name : '') : 'everyone who signs in for an approved kennel';
    var hint = bk
      ? 'Leave a blank line between paragraphs. A picture goes where its line is. {first name} becomes each person\'s first name, and anyone with no name stored gets their kennel\'s name. ' +
        (k || to === 'breeders' ? num(reach.named) + ' of the ' + num(reach.count) + ' people have a name stored. ' : '') +
        'Your mailing address and a link to stop announcement emails are added at the end. That link never stops account, payment or listing emails.'
      : 'Leave a blank line between paragraphs. A picture goes where its line is. {first name} becomes each person\'s first name, and anyone with no name stored gets "there", so "Hi {first name}," reads "Hi there,". To use another word, write {first name or friend}. ' +
        (c.audiences ? num(c.named || 0) + ' of the ' + num(c.audiences.all) + ' people you can send to have a name stored. ' : '') +
        'The unsubscribe link and your mailing address are added at the end of every email.';
    var lists = c && c.lists ? c.lists : [], ml = c ? mailList(c) : 'family';
    var aud = '<fieldset class="field" style="border:0;padding:0;margin:0 0 1rem;display:grid;gap:.4rem"><legend style="font-weight:600;padding:0;margin-bottom:.3rem">Send to</legend>' +
      // Named mailing lists (Alex, 2026-12-09). A list email goes to one list, and its counts below are that list's.
      (o.owner && lists.length > 1 ? '<div class="camp-list" style="display:flex;gap:.5rem;align-items:center;flex-wrap:wrap;margin-bottom:.2rem"><label for="camp-list" style="font-weight:600">Mailing list</label><select id="camp-list" style="max-width:26rem"' + (to === 'list' ? '' : ' disabled') + '>' +
        lists.map(function (l) { return '<option value="' + esc(l.id) + '"' + (l.id === ml ? ' selected' : '') + '>' + esc(l.name) + '</option>'; }).join('') + '</select></div>' : '') +
      (o.owner ? radio('subscribers', 'Subscribers only, ' + num(cnt.subscribers) + ' people', to === 'list') +
        radio('all', 'All contacts who have not unsubscribed, ' + num(cnt.all) + ' people', false) +
        // A send to selected people (Alex, 2026-11-05). The people are ticked in the list below and saved on the draft as they are ticked.
        radio('selected', 'Selected people, <span id="aud-selected-n">' + num(cnt.selected) + '</span> ticked', false) : '') +
      radio('breeders', 'Every approved breeder, ' + plural(all.count, 'person', 'people'), to === 'breeders') +
      radio('breeder', 'One kennel' + (k ? ', ' + plural(reach.count, 'person', 'people') : ''), to === 'breeder') +
      '<div class="camp-kennel"><label class="sr" for="camp-kennel">Kennel</label><select id="camp-kennel"' + (to === 'breeder' ? '' : ' disabled') + '><option value="">Choose a kennel</option>' +
        kennels.map(function (x) { return '<option value="' + esc(x.id) + '"' + (k && x.id === k.id ? ' selected' : '') + '>' + esc(x.business_name || 'Unnamed kennel') + (x.status && x.status !== 'approved' ? ' (not approved)' : '') + '</option>'; }).join('') + '</select></div>' +
      (to === 'list' ? '<div class="hint">' + (lists.length > 1 ? 'Every choice here reaches only the mailing list chosen above. ' : '') +
        'All contacts adds imported contacts who never subscribed, for announcements such as the new site. For selected people, tick each person in the list below, using the filter to find them. Someone who unsubscribed cannot be ticked.</div>' +
        (edit ? '<div class="btn-row" style="margin-top:.2rem"><button class="btn btn-sm btn-quiet" type="button" id="pick-shown">Tick everyone on this page</button><button class="btn btn-sm btn-quiet" type="button" id="pick-clear">Clear ticks</button></div>' : '') : '') +
      (bk ? '<p class="hint" id="bemail-reach">' + (to === 'breeder' && !k ? 'Choose the kennel.'
        : 'This email goes to ' + plural(reach.count, 'person', 'people') + ', ' + esc(who) + '. ' + (to === 'breeders' ? 'Kennels still signing up or waiting for approval are left out, and each address gets one copy. ' : 'It is recorded in the kennel\'s Activity. ') +
          (reach.opted_out ? plural(reach.opted_out, 'person has', 'people have') + ' turned announcement emails off and will not get it. ' : '') +
          (k && k.status !== 'approved' ? 'This kennel is not approved.' : '')) + '</p>' : '') +
      '</fieldset>';
    var others = o.rows.filter(function (x) { return x.status === 'draft' && (!edit || x.id !== edit.id); }).length;
    return '<section class="card" id="emails-card"><h2>' + (o.owner ? 'Emails' : 'Emails to breeders') + '</h2>' +
      (o.owner ? '<form id="addr-form" class="addr-form" novalidate><div class="field"><label for="mail-addr">Mailing address, shown at the foot of every email</label>' +
        '<textarea id="mail-addr" style="min-height:64px" placeholder="Street address or PO box, city, state and ZIP">' + esc(c.address || '') + '</textarea>' +
        '<div class="hint">The law on marketing email requires a postal address in every email. A PO box is fine.</div></div>' +
        '<button class="btn btn-sm" type="submit">Save address</button></form>'
        : b.address ? '' : '<p class="notice notice-alert small">An owner has to add the mailing address on the Mailing list screen before anything can be sent.</p>') +
      '<div class="btn-row" style="justify-content:space-between;align-items:center;margin:0 0 .6rem"><p class="small" id="camp-open" style="margin:0">' +
        (edit ? 'Editing the draft "' + esc(edit.subject) + '".' : 'Writing a new email.') + (others ? ' ' + plural(others, 'other draft is', 'other drafts are') + ' in the emails below.' : '') + '</p>' +
        (edit ? '<a class="btn btn-sm" href="' + esc(mailHere(['draft=new'])) + '">New email</a>' : '') + '</div>' +
      '<form id="camp-form" novalidate' + (edit ? ' data-id="' + esc(edit.id) + '"' : '') + '>' +
      campaignComposer(edit, { hint: hint, noName: 'As someone with no name', gets: bk ? 'Drawn the way breeders get it.' : 'Drawn the way the list gets it.', after: aud +
      '<div class="btn-row"><button class="btn" type="submit">Save draft</button>' +
      (edit ? '<button class="btn" type="button" id="camp-test">Send me a test</button><button class="btn btn-primary" type="button" id="camp-send"' + (bk && (!reach.count || (to === 'breeder' && !k)) ? ' disabled' : '') + '>' +
        (bk ? 'Send to ' + plural(reach.count, 'person', 'people') : sendLabel(c, 'subscribers')) + '</button>' +
        '<button class="btn btn-quiet" type="button" id="camp-delete">Delete draft</button>' : '') + '</div>' }) + '</form>' +
      ((c ? c.email_mode : b.email_mode) === 'log' ? '<p class="notice small">Real email is not switched on yet, so sends land in the test mailbox.</p>' : '') +
      mailHistory(o.rows, edit ? edit.id : '') +
      (o.owner ? '<p class="small muted">A large list goes out in batches of about 400 every 15 minutes, so 3,000 people take about two hours.</p>' : '') + '</section>';
  }
  function mailHistory(rows, openId) {
    if (!rows.length) return '';
    function when(x) { return day(x.sent_at || x.send_started_at || x.updated_at); }
    // Alex, 2026-12-10. What happened after sending, from Resend's notices and the unsubscribe links (migrations/0111).
    // An email sent before results were kept shows none.
    var RESULTS = [['delivered', 'Delivered'], ['opened', 'Opened'], ['clicked', 'Clicked'], ['unsubscribed', 'Unsubscribed'], ['bounced', 'Bounced'], ['complained', 'Spam reports']];
    function sentCell(x) { return x.sent_count + (x.failed_count ? ' <span class="muted small">' + x.failed_count + ' failed</span>' : ''); }
    // Only the figures above zero, so the table fits beside the subject. Nothing back yet means Resend has reported nothing.
    function resultBits(x) {
      return RESULTS.filter(function (r) { return x[r[0]]; }).map(function (r) { return x[r[0]] + ' ' + (x[r[0]] === 1 && r[0] === 'complained' ? 'spam report' : r[1].toLowerCase()); });
    }
    function resultCell(x, draft) {
      if (draft || !x.has_results) return '<td></td>';
      var bits = resultBits(x);
      return '<td class="small">' + (bits.length ? esc(bits.join(', ')) : '<span class="muted">Nothing back yet</span>') + '</td>';
    }
    function resultLine(x) {
      var bits = x.has_results ? resultBits(x) : [];
      return bits.length ? ', ' + bits.join(', ') : '';
    }
    var shown = rows.some(function (x) { return x.has_results; });
    return '<div class="table-wrap"><table class="list" id="mail-history"><thead><tr><th>Subject</th><th>To</th><th>Status</th><th class="num">Sent</th><th>Results</th><th>When</th></tr></thead><tbody>' +
      rows.map(function (x) {
        var draft = x.status === 'draft';
        var subj = !draft ? esc(x.subject) : x.id === openId ? esc(x.subject) + ' <span class="pill">Open</span>' : '<a href="' + esc(mailHere(['draft=' + encodeURIComponent(x.id)])) + '">' + esc(x.subject) + '</a>';
        // A list draft's audience is chosen when it is sent, and a breeder draft's when it is written.
        var to = draft && mailKind(x.audience) === 'list' ? (x.list_name || 'The list') : audienceName(x);
        return '<tr><td>' + subj + '</td><td>' + esc(to) + '</td><td>' + esc(CAMPAIGN_STATUS[x.status]) + (x.status === 'sending' ? ' <span class="muted small">' + x.sent_count + ' of ' + x.total + '</span>' : '') + '</td>' +
          '<td class="num">' + (draft ? '' : sentCell(x)) + '</td>' + resultCell(x, draft) + '<td class="when">' + esc(when(x)) + '</td>' +
          mcell(mrow({ name: subj, side: '<span class="pill">' + esc(CAMPAIGN_STATUS[x.status]) + '</span>',
            sub: esc(when(x) + ', ' + to + (draft ? '' : ', ' + x.sent_count + ' sent' + (x.status === 'sending' ? ' of ' + x.total : '') + (x.failed_count ? ', ' + x.failed_count + ' failed' : '') + resultLine(x))), acts: '' }));
      }).join('') + '</tbody></table></div>' +
      (shown ? '<p class="hint" id="mail-results-hint">Opens are not counted, because tracking them can push account and payment emails into spam. ' +
        'Anyone whose address bounces or who reports an email as spam is taken off the list for you.</p>' : '');
  }
  function wireMail(o) {
    var m = o.m, to = m.to, b = o.b, k = to === 'breeder' ? b.kennel : null, c = o.c, bk = to !== 'list', f = $('#camp-form'), id = f.dataset.id || '';
    var path = bk ? '/api/breeder-emails/' : '/api/campaigns/';
    function again(hash) { if (location.hash === hash) listScreen(); else location.hash = hash; }
    function oops(err) { showError(f, err); }
    var af = $('#addr-form');
    if (af) af.addEventListener('submit', function (e) {
      e.preventDefault();
      api('PUT', '/api/mailing-address', { address: $('#mail-addr').value }).then(function () { toast('Address saved'); listScreen(); }).catch(function (err) { showError(af, err); });
    });
    if (!id && mailHeld) { $('#camp-subject').value = mailHeld.subject; $('#camp-body').value = mailHeld.body; }
    mailHeld = null;
    // Alex, 2026-12-07. The email box grows with what is written, up to 800px, so more of a long email shows beside its preview.
    var ta = $('#camp-body');
    function grow() { ta.style.height = 'auto'; ta.style.height = Math.min(Math.max(ta.scrollHeight + 2, 260), 800) + 'px'; }
    ta.addEventListener('input', grow); grow();
    wirePictures(f, wirePreview(f, bk ? { kind: 'breeder', kennel: k ? k.name : 'Sample Kennel', gets: 'Drawn the way breeders get it.',
      fallback: 'or as ' + (k ? 'the kennel name' : 'a sample kennel name') + ' for someone with no name stored.' } : undefined));
    function text() { return { subject: $('#camp-subject').value, body: $('#camp-body').value }; }
    // Saves the words and gives back the draft's id. A new email is made for the audience chosen.
    function saveText() {
      var body = text();
      if (id) return api('PUT', path + id, body).then(function () { return id; });
      if (to === 'breeder' && !m.bid) return Promise.reject(new Error('Choose the kennel first.'));
      if (to === 'breeder') body.breeder_id = m.bid;
      if (!bk) body.list_id = mailList(c);
      return api('POST', bk ? '/api/breeder-emails' : '/api/campaigns', body).then(function (r) { return r.id; });
    }
    f.addEventListener('submit', function (e) {
      e.preventDefault();
      saveText().then(function (nid) { toast('Draft saved'); again(mailHere(['draft=' + encodeURIComponent(nid)])); }).catch(oops);
    });
    var sbtn = $('#camp-send'), sel = $('#camp-kennel');
    function chosen() { var r = f.querySelector('input[name="camp-audience"]:checked'); return r ? r.value : o.owner ? 'subscribers' : 'breeders'; }
    // Moving between the list, every breeder and one kennel saves the words first, then moves the draft.
    function move(kind, bid) {
      var q = function (x) { return x.concat(bid ? ['breeder=' + encodeURIComponent(bid)] : []); };
      if (!id) { mailHeld = text(); again(mailHere(q(['draft=new', 'to=' + kind]))); return; }
      var t = text(), first = t.subject.trim() && t.body.trim() ? saveText() : Promise.resolve(id);
      first.then(function () { return api('PUT', '/api/campaigns/' + id + '/audience', { audience: kind === 'list' ? 'subscribers' : kind, breeder_id: bid || null }); })
        .then(function () { toast('Draft saved and moved'); again(mailHere(['draft=' + encodeURIComponent(id)])); })
        .catch(function (err) { toast(err.message); listScreen(); });
    }
    $$('input[name="camp-audience"]', f).forEach(function (r) {
      r.addEventListener('change', function () {
        var v = chosen(), kind = mailKind(v);
        if (sel) sel.disabled = v !== 'breeder';
        if (kind === 'list' && to === 'list') { if (sbtn) sbtn.textContent = sendLabel(c, v); return; }
        if (kind === 'breeder' && !sel.value) { sel.focus(); return; }
        move(kind, kind === 'breeder' ? sel.value : '');
      });
    });
    if (sel) sel.addEventListener('change', function () { if (sel.value && !(to === 'breeder' && sel.value === m.bid)) move('breeder', sel.value); });
    // Choosing the mailing list. A draft saves its words and its list, and a new email keeps the choice for its first save.
    var lsel = $('#camp-list');
    if (lsel) lsel.addEventListener('change', function () {
      if (!id) { mailNewList = lsel.value; mailHeld = text(); listScreen(); return; }
      var t = text(), first = t.subject.trim() && t.body.trim() ? saveText() : Promise.resolve(id);
      first.then(function () { return api('PUT', '/api/campaigns/' + id + '/list', { list_id: lsel.value }); })
        .then(function () { toast('Draft saved for ' + lsel.options[lsel.selectedIndex].text); listScreen(); })
        .catch(function (err) { toast(err.message); listScreen(); });
    });
    var tb = $('#camp-test');
    if (tb) tb.addEventListener('click', function () {
      api('POST', path + id + '/test', {}).then(function (x) { toast('Test sent to ' + x.to); }).catch(oops);
    });
    var del = $('#camp-delete');
    if (del) del.addEventListener('click', function () {
      if (!pcConfirm(del, 'Delete this draft? Nothing has been sent.', { yes: 'Delete draft' })) return;
      api('DELETE', path + id).then(function () { toast('Draft deleted'); again(mailHere([])); }).catch(oops);
    });
    if (sbtn) sbtn.addEventListener('click', function () {
      var subj = $('#camp-subject').value;
      if (bk) {
        var n = b.reach.count, who = k ? 'the people who sign in for ' + k.name : 'everyone who signs in for an approved kennel';
        if (!pcConfirm(sbtn, 'Send "' + subj + '" to ' + plural(n, 'person', 'people') + ', ' + who + '? Save any changes first. This cannot be undone.', { yes: k ? 'Send to this kennel' : 'Send to breeders' })) return;
        api('POST', path + id + '/send', { confirm_count: n }).then(function (x) { toast('Sending to ' + plural(x.total, 'person', 'people')); again(mailHere([])); }).catch(oops);
        return;
      }
      var a = chosen(), cn = audienceCounts(c)[a], ln = (c.lists || []).filter(function (l) { return l.id === mailList(c); })[0];
      if (!pcConfirm(sbtn, 'Send "' + subj + '" to ' + cn.toLocaleString('en-US') + ' people on ' + (ln ? ln.name : 'the family mailing list') + ' (' + AUDIENCE_NAMES[a].toLowerCase() + ')? Save any changes first. This cannot be undone.', { yes: a === 'selected' ? 'Send to these people' : 'Send to the list' })) return;
      api('POST', path + id + '/send', { audience: a, confirm_count: cn, list_id: mailList(c) }).then(function (r) { toast('Sending to ' + r.total + ' people'); again(mailHere([])); }).catch(oops);
    });
  }
  // Staff write breeder emails here and never see the subscriber list.
  function staffMailScreen() {
    var p = params();
    Promise.all([refreshStats(), api('GET', '/api/breeder-emails'), api('GET', '/api/breeders?status=approved')]).then(function (r) {
      var m = mailTarget(p, r[1].campaigns, false);
      return (m.bid ? api('GET', '/api/breeder-emails?breeder=' + encodeURIComponent(m.bid)) : Promise.resolve(r[1])).then(function (b) { return [b, r[2], m]; });
    }).then(function (r) {
      var o = { owner: false, c: null, b: r[0], kennels: r[1], m: r[2], rows: r[0].campaigns };
      shell(head('Mailing list', 'Emails to breeders. Write an email below, choose every approved breeder or one kennel, send yourself a test, then send it.') + mailCard(o));
      wireMail(o);
    });
  }

  // The Breeder emails screen was folded into the Mailing list (Alex, 2026-12-07), so an old link opens it there.
  function breederEmailsLink() {
    var p = params();
    location.replace('#/list' + (p.id ? '?draft=' + encodeURIComponent(p.id) : p.breeder ? '?breeder=' + encodeURIComponent(p.breeder) : ''));
  }

  // ------------------------------------------------------------ reports (plan P3.7)
  function csvLink(name) { return '<a class="btn btn-sm" href="/api/reports/' + name + '.csv" download>Download CSV</a>'; }
  // Three tabs in place of eight (Alex, 2026-12-29). The tab stays in the address, so a reload or a shared link opens
  // the same one, and an address from before that change opens the tab its report moved to.
  var REPORT_TABS = [['traffic', 'Views and clicks'], ['moving', 'What is moving'], ['money', 'Listings and revenue']];
  var REPORT_MOVED = { months: 'money', 'new': 'money', breeds: 'moving', searches: 'moving', sales: 'moving' };
  // ------------------------------------------------------------ subscription plans (lib/plans.js)
  var PLAN_STATUS = { active: '<span class="pill pill-ok">Active</span>', past_due: '<span class="pill pill-alert">Card failed</span>', canceled: '<span class="pill">Ended</span>' };
  function planState(k) {
    if (k.list_free && !k.plan_key) return '<span class="pill pill-ok">Listed free</span>';
    if (!k.plan_key) return k.status === 'canceled' ? PLAN_STATUS.canceled : '<span class="pill">No plan</span>';
    return (PLAN_STATUS[k.status] || '') + (k.stopping ? ' <span class="pill pill-gold">Stops ' + esc(day(k.current_period_end)) + '</span>' : '');
  }
  /* A kennel's plan in its drawer, with the two settings only Puppy Connection changes. */
  function planPanel(k) {
    if (!k) return '';
    var owner = state.who.role === 'owner';
    var line = k.plan_key ? '<b>' + esc(k.plan_name) + ', up to ' + k.limit + ' puppies.</b> ' + k.in_use + ' of ' + k.limit + ' places in use, ' + esc(money(k.price_cents)) + ' a month.' +
        (k.status === 'past_due' ? ' The card failed' + (k.past_due_since ? ' on ' + esc(day(k.past_due_since)) : '') + '. Stripe is trying it again and the listings stay up.' : '') +
        (k.stopping ? ' The breeder stopped the plan, and its puppies come off the site on ' + esc(day(k.current_period_end)) + '.' : '')
      : '';
    // With no plan, the heading says it all. Alex, 2026-12-24: each setting on one line, its control on the right.
    var none = k.plan_key ? '' : '<span class="hint">' + (k.status === 'canceled' && k.ended_at ? 'Ended ' + esc(day(k.ended_at)) + '. ' : '') + (k.list_free ? 'New puppies go live with no payment.' : 'Each puppy is listed on its own.') + '</span>';
    var form = owner ? '<form id="plan-settings" class="plan-set" novalidate>' +
      '<label class="ps-row" for="plan-free"><span><b>List puppies free</b><span class="hint">Puppies this breeder lists from now on go live with no payment, from the portal or their own website editor. Turning it off changes new listings only.</span></span>' +
        '<input type="checkbox" id="plan-free"' + (k.list_free ? ' checked' : '') + '></label>' +
      '<label class="ps-row" for="plan-premier"><span><b>Offer Premier</b><span class="hint">Shows Premier, up to 100 puppies for $189 a month, on this breeder\'s Plan page.</span></span>' +
        '<input type="checkbox" id="plan-premier"' + (k.premier_enabled ? ' checked' : '') + '></label>' +
      '<label class="ps-row" for="plan-limit"><span><b>Custom puppy limit</b><span class="hint">For a kennel above 100 puppies. Leave it blank to use the plan\'s limit.</span></span>' +
        '<input id="plan-limit" type="number" min="1" max="5000" step="1" value="' + esc(k.limit_override || '') + '" placeholder="None"></label>' +
      '<div class="ps-foot"><button class="btn btn-sm" type="submit">Save plan settings</button></div></form>' : '';
    if (!line && !form) return pn('Plan', '', planState(k) + none, 'flat');
    // Closed unless a card failed, since the heading already says which plan and how full it is.
    var short = k.plan_key ? '<span class="hint">' + esc(k.plan_name) + ', ' + k.in_use + ' of ' + k.limit + ' places in use</span>' : none;
    return foldPn(k.breeder_id + ':plan', 'Plan', (line ? '<p>' + line + '</p>' : '') + form, planState(k) + short, k.status === 'past_due');
  }
  function plansScreen() {
    Promise.all([refreshStats(), api('GET', '/api/plans')]).then(function (r) {
      var d = r[1];
      var on = d.kennels.filter(function (k) { return k.plan_key; });
      var offered = d.kennels.filter(function (k) { return !k.plan_key && (k.premier_enabled || k.limit_override); });
      var given = d.kennels.filter(function (k) { return k.list_free; });
      function month(m) { return esc(new Date(m + '-15T12:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric' })); }
      var names = {}; d.plans.forEach(function (p) { names[p.key] = p.name + ', up to ' + p.limit; });
      var billed = on.filter(function (k) { return k.status === 'active' && !k.stopping; }).length;
      shell(head('Plans', 'Each breeder on a monthly plan, the places they are using, and what the plans bring in.') +
        (d.on ? '' : '<p class="notice">Plans are not open to breeders yet. They open once the three plan prices are set in Stripe.</p>') +
        (d.failed ? '<p class="notice notice-alert"><b>' + plural(d.failed, 'plan card') + ' failed.</b> Stripe tries the card again and emails the breeder. The listings stay on the site until the plan ends.</p>' : '') +
        '<section class="card"><h2>Plans bring in ' + esc(money(d.monthly_cents) || '$0') + ' a month</h2><p class="muted" style="margin:0">From ' + plural(billed, 'breeder') + ' on a plan that renews. ' +
        d.plans.map(function (p) { return p.name + ' is up to ' + p.limit + ' puppies for ' + money(p.price_cents); }).join(', ') + '. Premier shows only to a breeder you offer it to, in their drawer.</p></section>' +
        '<section class="card"><h2>Breeders on a plan</h2>' + (on.length ? '<div class="table-wrap"><table class="list"><thead><tr><th>Breeder</th><th>Plan</th><th class="num">Places in use</th><th>Status</th><th class="hide-sm">Next payment</th></tr></thead><tbody>' +
          on.map(function (k) {
            return '<tr><td><a href="#/breeders/' + esc(k.breeder_id) + '"><b>' + esc(k.business_name) + '</b></a></td><td>' + esc(k.plan_name) + ', up to ' + k.limit + '<span class="sub">' + esc(money(k.price_cents)) + ' a month</span></td>' +
              '<td class="num">' + k.in_use + ' of ' + k.limit + '</td><td>' + planState(k) + '</td><td class="hide-sm">' + (k.stopping || k.status !== 'active' ? '' : esc(day(k.current_period_end))) + '</td></tr>';
          }).join('') + '</tbody></table></div>' : '<p class="muted small">No breeder is on a plan yet.</p>') +
          (offered.length ? '<p class="hint" style="margin:.6rem 0 0">Offered Premier or given a limit of your own, with no plan yet: ' + offered.map(function (k) { return '<a href="#/breeders/' + esc(k.breeder_id) + '">' + esc(k.business_name) + '</a>'; }).join(', ') + '.</p>' : '') +
          (given.length ? '<p class="hint" style="margin:.6rem 0 0">Listed free: ' + given.map(function (k) { return '<a href="#/breeders/' + esc(k.breeder_id) + '">' + esc(k.business_name) + '</a>'; }).join(', ') + '.</p>' : '') + '</section>' +
        '<section class="card"><h2>Plan income by month</h2>' + (d.months.length ? '<div class="table-wrap"><table class="list"><thead><tr><th>Month</th><th>Plan</th><th class="num">Breeders</th><th class="num">Income</th></tr></thead><tbody>' +
          d.months.map(function (m) { return '<tr><td>' + month(m.month) + '</td><td>' + esc(names[m.plan_key] || m.plan_key || '') + '</td><td class="num">' + m.kennels + '</td><td class="num">' + esc(money(m.income_cents)) + '</td></tr>'; }).join('') +
          '</tbody></table></div>' : '<p class="muted small">No plan payment has been taken yet.</p>') +
          '<p class="hint" style="margin:.6rem 0 0">Plan payments as Stripe reported them paid. Single listings are on the Reports screen.</p></section>');
    });
  }

  /* Listings and revenue: the month table and new breeders by month, for the months the chosen days touch. */
  var moneyData = null;
  function moneyTab(box, range) {
    var show = function (d) {
      if (!document.body.contains(box)) return;
      var inRange = function (m) { return !range || (m.month >= range.from.slice(0, 7) && m.month <= range.to.slice(0, 7)); };
      var month = function (m) { return esc(new Date(m + '-15T12:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric' })); };
      var table = function (id, title, head, rows, rowFn, emptyText, csv) {
        return '<section class="card" id="' + id + '"><div class="page-head" style="margin-bottom:.4rem"><div><h2 style="margin:0">' + esc(title) + '</h2></div><div class="head-actions">' + csvLink(csv) + '</div></div>' +
          (rows.length ? '<div class="table-wrap"><table class="list"><thead><tr>' + head + '</tr></thead><tbody>' + rows.map(rowFn).join('') + '</tbody></table></div>' : '<p class="muted small">' + esc(emptyText) + '</p>') + '</section>';
      };
      box.innerHTML = table('r-months', 'Listings and revenue by month', '<th>Month</th><th class="num">Paid</th><th class="num hide-sm" title="Listed without payment because the listing package the breeder bought covers it">Package</th><th class="num hide-sm">Comped</th><th class="num">Revenue</th><th class="num hide-sm">Refunded</th><th class="num">Net</th>', d.months.filter(inRange), function (m) {
        return '<tr><td>' + month(m.month) + '</td><td class="num">' + m.paid_listings + '</td><td class="num hide-sm">' + m.package_listings + '</td><td class="num hide-sm">' + m.comped_listings + '</td>' +
          '<td class="num">' + esc(money(m.revenue_cents)) + '</td><td class="num hide-sm">' + esc(money(m.refunded_cents)) + '</td><td class="num">' + esc(money(m.revenue_cents - m.refunded_cents)) + '</td></tr>';
      }, 'No listings were paid for or comped in these months.', 'months') +
        table('r-new', 'New breeders by month', '<th>Month</th><th class="num">Signed up</th><th class="num">Approved now</th>', d.new_breeders.filter(inRange), function (m) {
          return '<tr><td>' + month(m.month) + '</td><td class="num">' + m.signed_up + '</td><td class="num">' + m.approved + '</td></tr>';
        }, 'No breeders signed up through the portal in these months.', 'new_breeders') +
        '<p class="hint">Each month shows in full, even when the days chosen cover part of it. A download holds every month.</p>';
    };
    if (moneyData) { show(moneyData); return; }
    box.innerHTML = '<p class="muted small">Loading.</p>';
    api('GET', '/api/reports').then(function (d) { moneyData = d; show(d); }).catch(function () { box.innerHTML = '<p class="muted small">The months could not be loaded. Reload the page to try again.</p>'; });
  }
  function reportsScreen() {
    moneyData = null;
    refreshStats().then(function () {
      var q = params(), tab = REPORT_MOVED[q.tab] || (q.tab === 'moving' || q.tab === 'money' ? q.tab : 'traffic'), screen;
      shell('<div class="rp-head"><h1>Reports</h1><div class="rtabs" role="tablist" aria-label="Reports">' + REPORT_TABS.map(function (t) {
          return '<button type="button" role="tab" id="rt-' + t[0] + '" aria-controls="r-screen" aria-selected="' + (t[0] === tab) + '" data-tab="' + t[0] + '">' + esc(t[1]) + '</button>';
        }).join('') + '</div></div><div id="r-screen" role="tabpanel" aria-labelledby="rt-' + tab + '"></div>');
      function open(to) {
        tab = to;
        $$('.rtabs [data-tab]').forEach(function (x) { x.setAttribute('aria-selected', String(x.dataset.tab === to)); });
        $('#r-screen').setAttribute('aria-labelledby', 'rt-' + to);
        // Kept in the address without a hashchange, so the screen is not fetched again.
        history.replaceState(null, '', '#/reports' + (to === 'traffic' ? '' : '?tab=' + to));
        screen.tab(to);
      }
      $$('.rtabs [data-tab]').forEach(function (b) { b.addEventListener('click', function () { open(b.dataset.tab); }); });
      screen = window.pcTraffic.mount($('#r-screen'), { tab: tab, show: ['breeds', 'breeders', 'puppies'].indexOf(q.show) >= 0 ? q.show : '', open: open, money: moneyTab });
    });
  }

  // ------------------------------------------------------------ breeder reports
  /* Amber via Alex, 2026-12-12. Every approved breeder's month at a glance, sortable, with each
     breeder's printable report and Print all for the monthly mailing (lib/breeder-report.js). */
  function breederReportsScreen() {
    var asked = params().month || '';
    Promise.all([refreshStats(), api('GET', '/api/breeder-reports' + (asked ? '?month=' + encodeURIComponent(asked) : ''))]).then(function (r) {
      var d = r[1];
      function monthName(m) { return new Date(m + '-15T12:00:00Z').toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }); }
      var prevName = new Date(d.month + '-01T12:00:00Z'); prevName.setUTCMonth(prevName.getUTCMonth() - 1);
      prevName = prevName.toLocaleDateString('en-US', { month: 'long', timeZone: 'UTC' });
      var pick = '<label class="sr" for="rep-month">Month</label><select id="rep-month">' + d.months.map(function (m) {
        return '<option value="' + m + '"' + (m === d.month ? ' selected' : '') + '>' + esc(monthName(m)) + '</option>'; }).join('') + '</select>';
      shell(head('Breeder reports', 'Page views and clicks to reach each approved breeder in ' + esc(monthName(d.month)) + '. Open a breeder to read or print their report.',
        pick + '<a class="btn btn-primary" href="/reports/breeders?month=' + d.month + '" target="_blank" rel="noopener">Print all breeders</a>') +
        listPanel({ id: 'rep', find: 'Breeder or town' }) +
        '<p class="hint">A view is one opening of the breeder\'s kennel page or a puppy page. A click is a tap on their website, phone, email or Facebook link, or a puppy\'s button to their own page, to reserve or to place a deposit, counted together. Counting began November 1, 2026.</p>');
      $('#rep-month').addEventListener('change', function () { location.hash = '#/breeder-reports?month=' + this.value; });
      function change(now, was) {
        if (!d.prev_counted) return '';
        if (!was) return now ? '<span class="sub">none in ' + esc(prevName) + '</span>' : '';
        var pct = Math.round((now - was) / was * 100);
        return '<span class="sub">' + (pct > 0 ? '+' : '') + pct + '% on ' + esc(prevName) + '</span>';
      }
      list($('#rep'), { rows: d.breeders, text: function (b) { return [b.business_name, b.city, b.state].join(' '); },
        head: sh('name', 'Breeder') + sh('views', 'Views', 'num') + sh('clicks', 'Clicks', 'num') + sh('listed', 'Listed now', 'num') + sh('drafts', 'Drafts', 'num hide-sm') + sh('more', 'To do', 'num hide-sm') + '<th><span class="sr">Report</span></th>',
        sorts: { name: function (b) { return norm(b.business_name); }, views: function (b) { return b.views; }, clicks: function (b) { return b.clicks; },
          listed: function (b) { return b.listed; }, drafts: function (b) { return b.drafts; }, more: function (b) { return b.more; } },
        sortFirst: { views: -1, clicks: -1, listed: -1, drafts: -1, more: -1 }, sort: ['views', -1],
        row: function (b) {
          return '<tr><td><b>' + esc(b.business_name) + '</b><span class="sub">' + esc([b.city, b.state].filter(Boolean).join(', ')) + '</span></td>' +
            '<td class="num">' + b.views + change(b.views, b.prev_views) + '</td><td class="num">' + b.clicks + change(b.clicks, b.prev_clicks) + '</td>' +
            '<td class="num">' + (b.listed ? b.listed : '<span class="pill pill-gold">None</span>') + '</td><td class="num hide-sm">' + b.drafts + '</td><td class="num hide-sm">' + b.more + '</td>' +
            '<td class="num"><a class="btn btn-sm" href="/reports/breeders/' + encodeURIComponent(b.id) + '?month=' + d.month + '" target="_blank" rel="noopener">Report</a></td></tr>';
        },
        mrow: function (b) {
          return mrow({ name: esc(b.business_name), side: b.listed + ' listed', sub: esc(b.views + ' views, ' + b.clicks + ' clicks'), acts: '<a class="btn btn-sm" href="/reports/breeders/' + encodeURIComponent(b.id) + '?month=' + d.month + '" target="_blank" rel="noopener">Report</a>' });
        },
        emptyTitle: 'No approved breeders', emptyText: 'Approved breeders show here with their month.' });
    }).catch(function (err) { shell(head('Breeder reports') + '<p class="error" role="alert">' + esc(err.message) + '</p>'); });
  }

  // ------------------------------------------------------------ activity
  function activity() {
    Promise.all([refreshStats(), api('GET', '/api/audit')]).then(function (r) {
      shell(head('Activity', 'Everything breeders and operators have done, newest first.') + listPanel({ id: 'audit', find: 'Who, what or record', q: params().q }));
      list($('#audit'), { rows: r[1], text: function (a) { return [a.actor, a.action, a.entity, a.entity_id].join(' '); },
        head: sh('at', 'When') + sh('who', 'Who') + sh('what', 'What') + '<th class="hide-md">Record</th>',
        sorts: { at: function (a) { return a.id; }, who: function (a) { return a.actor; }, what: function (a) { return a.action; } }, sortFirst: { at: -1 },
        mrow: function (a) {
          return mrow({ name: esc(a.action), sub: esc(when(a.at) + ', ' + a.actor + ' (' + a.actor_type + ')'), title: a.entity + ' ' + a.entity_id, acts: '' });
        },
        row: function (a) {
          return '<tr><td class="when">' + esc(when(a.at)) + '</td><td>' + esc(a.actor) + '<span class="sub">' + esc(a.actor_type) + '</span></td><td>' + esc(a.action) + '</td><td class="small muted hide-md">' + esc(a.entity) + ' ' + esc(a.entity_id) + '</td></tr>';
        },
        emptyTitle: 'Nothing has happened yet', emptyText: 'Sign-ups, approvals, edits and payments are recorded here as they happen.' });
    });
  }

  // Workplan A17. checklist.js draws the launch checklist with these.
  window.pcAdmin = { api: api, esc: esc, day: day, when: when, plural: plural, $: $, $$: $$, params: params, state: state,
    shell: shell, head: head, toast: toast, showError: showError, openDrawer: openDrawer, closeDrawer: closeDrawer };

  function render() {
    closeDrawer();
    state.route = (location.hash || '#/').replace(/^#\/?/, '');
    var r = state.route.split('?')[0].split('/')[0];
    ({ '': overview, approvals: approvals, breeders: breeders, listings: listings, payments: payments, settings: settings, activity: activity, search: search,
      breeds: breedsScreen, terms: termsScreen, publish: publishScreen, email: emailScreen, reports: reportsScreen, plans: plansScreen, 'breeder-reports': breederReportsScreen, reported: reportedScreen, 'photo-review': photoReviewScreen, list: listScreen, 'breeder-emails': breederEmailsLink, people: peopleScreen,
      checklist: function () { window.pcChecklist.screen(); } }[r] || overview)();
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', render);

  api('GET', '/api/whoami').then(function (w) { state.who = w; render(); })
    .catch(function (err) { app.innerHTML = '<main class="plain-card" style="margin:3rem auto"><h1>Not signed in</h1><p>' + esc(err.message) + '</p></main>'; });
})();
