/* The breeder portal. One page, hash routes, every edit in one drawer beside the list
   (the Teapup editor's pattern). All data comes from the portal Worker's JSON API. */
(function () {
  'use strict';

  var app = document.getElementById('app');
  var state = { config: null, me: null, breeds: [], listings: null, parents: null, route: '' };

  // ------------------------------------------------------------ helpers
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function money(c) { return c == null ? '' : '$' + (c / 100).toLocaleString('en-US', { minimumFractionDigits: c % 100 ? 2 : 0 }); }
  function dollars(c) { return c == null ? '' : String(c / 100); }
  function day(iso) {
    if (!iso) return '';
    var d = new Date(iso.length === 10 ? iso + 'T12:00:00Z' : iso);
    return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : (many || one + 's')); }
  /* Alex, 2026-12-19. A field can sit outside its form's box and still belong to it, through the
     form attribute, as the puppy editor's right-hand panels do. Asked of a form, these two also find
     those fields, so every lookup, save and fill that starts from the form still sees them. They are
     looked for in the form's own tree, because a form set aside under another drawer is out of the page. */
  function $(sel, root) { return root && root.tagName === 'FORM' && root.id ? $$(sel, root)[0] || null : (root || document).querySelector(sel); }
  function $$(sel, root) {
    var a = Array.prototype.slice.call((root || document).querySelectorAll(sel));
    if (root && root.tagName === 'FORM' && root.id) {
      Array.prototype.forEach.call(root.getRootNode().querySelectorAll('[form="' + root.id + '"]'), function (el) { if (a.indexOf(el) < 0 && el.matches(sel)) a.push(el); });
    }
    return a;
  }

  // ------------------------------------------------------------ busy states
  /* Amber, 2026-10-26: a slight lag when adding puppies, with no sign the press was taken. The
     button or form that starts a change is held busy until every request it led to has finished,
     including the reload after a save, so a second press cannot add a second copy. The label
     changes to Saving, Adding and so on only when the wait passes 150 ms, so quick actions do not
     flicker. Uploads that shrink a photo first say what they are doing through fileBusy. */
  var trigger = null, held = null, inflight = 0;
  var BUSY_WORDS = [[/^(save|accept|i accept)/i, 'Saving…'], [/^add/i, 'Adding…'], [/^submit/i, 'Submitting…'], [/^send/i, 'Sending…'],
    [/^sign in/i, 'Signing in…'], [/^(pay|relist)/i, 'Opening checkout…'], [/^remove/i, 'Removing…'], [/^copy/i, 'Copying…'],
    [/^(mark|make|move)/i, 'Updating…'], [/^(create|set|turn|confirm|verify|continue)/i, 'Working…']];
  function busyWord(el) {
    var t = (el.textContent || '').trim();
    for (var i = 0; i < BUSY_WORDS.length; i++) if (BUSY_WORDS[i][0].test(t)) return BUSY_WORDS[i][1];
    return 'Working…';
  }
  function markBusy(el, word) {
    el.dataset.busy = '1';
    el.setAttribute('aria-busy', 'true');
    if (el.tagName === 'BUTTON' || el.tagName === 'LABEL') {
      if (el.tagName === 'BUTTON' && !el.disabled) { el.disabled = true; el.dataset.busyDisabled = '1'; }
      el.style.minWidth = el.offsetWidth + 'px';
      el.dataset.busyLabel = el.innerHTML;
      el.textContent = word || busyWord(el);
    }
    el.classList.add('is-busy');
  }
  function clearBusy(el) {
    if (!el || !el.dataset.busy) return;
    delete el.dataset.busy;
    el.removeAttribute('aria-busy');
    el.classList.remove('is-busy');
    if (el.dataset.busyLabel != null) { el.innerHTML = el.dataset.busyLabel; delete el.dataset.busyLabel; el.style.minWidth = ''; }
    if (el.dataset.busyDisabled) { el.disabled = false; delete el.dataset.busyDisabled; }
  }
  function hold(el, form) {
    if (held) return;
    held = { el: el, form: form, shown: false };
    if (form) form.dataset.busy = '1';
    el.dataset.busy = '1';
    held.timer = setTimeout(function () { if (held && held.el === el && !held.done) { held.shown = true; markBusy(el); } }, 150);
  }
  function release() {
    if (!held || inflight) return;
    var h = held; held = null; h.done = true;
    clearTimeout(h.timer);
    if (h.shown) clearBusy(h.el); else delete h.el.dataset.busy;
    if (h.form) delete h.form.dataset.busy;
  }
  function requestStarted(method) {
    inflight++;
    if (method !== 'GET' && trigger && !held) hold(trigger.el, trigger.form);
  }
  function requestEnded() {
    inflight--;
    // A save is usually followed by a reload of the list, started in the same turn, so wait one
    // turn before letting go.
    setTimeout(release, 0);
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('button');
    if (!b) return;
    if (b.dataset.busy || (b.form && b.form.dataset.busy)) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    trigger = { el: b, form: b.form || null };
    setTimeout(function () { if (trigger && trigger.el === b) trigger = null; }, 0);
  }, true);
  document.addEventListener('submit', function (e) {
    var f = e.target;
    if (f.dataset.busy) { e.preventDefault(); e.stopImmediatePropagation(); return; }
    var b = e.submitter || $('button[type=submit]', f) || $('button', f);
    if (!b) return;
    trigger = { el: b, form: f };
    setTimeout(function () { if (trigger && trigger.el === b) trigger = null; }, 0);
  }, true);
  /* For a file picker: the label that opens it says what is happening and the picker is locked
     until done(). set(text) changes the words, for a batch of photos. */
  function fileBusy(input, text) {
    var label = input.id ? $('label[for="' + input.id + '"]') : null;
    input.disabled = true;
    if (label) { markBusy(label, text); label.setAttribute('role', 'status'); }
    uploading++;
    var over = false;
    return {
      set: function (t) { if (label) label.textContent = t; },
      done: function () { if (!over) { over = true; uploading--; } input.disabled = false; if (label) { label.removeAttribute('role'); clearBusy(label); } },
    };
  }
  /* Alex, 2026-12-18, from Mary. Uploads carry on while the breeder moves to another record, but
     closing or reloading the tab stops them, so the browser asks first while one is running. */
  var uploading = 0;
  window.addEventListener('beforeunload', function (e) { if (uploading > 0) { e.preventDefault(); e.returnValue = ''; } });
  /* Run fn on each item, a few at a time, and resolve with the results in the items' order. */
  function eachLimit(items, n, fn) {
    var out = new Array(items.length), next = 0;
    function worker() {
      if (next >= items.length) return Promise.resolve();
      var i = next++;
      return Promise.resolve(fn(items[i], i)).then(function (v) { out[i] = v; return worker(); });
    }
    var runners = [];
    for (var k = 0; k < Math.min(n, items.length); k++) runners.push(worker());
    return Promise.all(runners).then(function () { return out; });
  }
  /* Whether the record with this form and id is the one open now. An upload that finishes after the
     breeder has moved on refreshes the lists without opening its record over the one she is on. */
  function isOpen(sel, id) { var f = $(sel); return !!f && f.dataset.rec === String(id); }

  function api(method, path, body, raw) {
    var base = path;
    return window.pcSaveAsking(function (names) {
      requestStarted(method);
      // The checks the person has already answered go in the body, or in the address for a photo.
      if (names.length && raw) path = base + (base.indexOf('?') < 0 ? '?' : '&') + 'confirm=' + names.join(',');
      else if (names.length) { body = Object.assign({}, body); body.confirm = names; }
      return apiFetch(method, path, body, raw).then(function (v) { requestEnded(); return v; }, function (e) { requestEnded(); throw e; });
    });
  }
  function apiFetch(method, path, body, raw) {
    var opts = { method: method, credentials: 'same-origin', headers: {} };
    if (raw) { opts.body = raw; opts.headers['content-type'] = raw.type || 'application/octet-stream'; }
    else if (body !== undefined) { opts.body = JSON.stringify(body); opts.headers['content-type'] = 'application/json'; }
    return fetch(path, opts).then(function (res) {
      return res.text().then(function (t) {
        var data = null;
        try { data = t ? JSON.parse(t) : null; } catch (e) { data = { error: t }; }
        if (res.status === 401) { state.me = null; render(); }
        // Workplan A27. Signed in to more than one kennel with none picked yet.
        if (res.status === 409 && data && data.choose) { location.href = data.choose; }
        if (!res.ok) { var err = new Error((data && data.error) || 'Something went wrong.'); err.data = data; err.status = res.status; throw err; }
        return data;
      });
    });
  }

  function toast(msg) {
    var t = document.createElement('div');
    t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, 3200);
  }

  function formData(form) {
    var out = {};
    $$('input, select, textarea', form).forEach(function (el) {
      if (!el.name) return;
      if (el.type === 'checkbox') out[el.name] = el.checked; else out[el.name] = el.value;
    });
    return out;
  }

  function showError(form, err) {
    // The line that says what a document filled in can also be marked as an error, and is not this one.
    var box = $('.error:not([data-pf-status])', form);
    if (!box) { box = document.createElement('p'); box.className = 'error'; box.setAttribute('role', 'alert'); form.appendChild(box); }
    var extra = err.data && err.data.problems ? '<br>' + err.data.problems.map(function (p) { return esc(p.puppy) + ': ' + esc(p.reason); }).join('<br>') : '';
    box.innerHTML = esc(err.message) + extra;
    // Save sits in a bar at the bottom of a record, so the message is brought into view.
    if (form.closest('.drawer') && box.scrollIntoView) box.scrollIntoView({ block: 'nearest' });
  }

  // ------------------------------------------------------------ drawer
  var lastFocus = null;
  /* Alex, 2026-10-27, after Teapup's editor: a record opens wide, about two thirds of a laptop
     window, with its details on the left and its photos, videos and documents on the right, so
     less of it needs scrolling. SPLIT marks where the right column starts. Under 1,200px wide the
     drawer keeps its narrow width and the two columns stack. */
  var SPLIT = '<i data-split hidden></i>';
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
  /* Alex, 2026-12-06. opts.head replaces the plain title bar (the puppy editor's dark header with
     its status), opts.foot adds a bar pinned to the bottom with Save in it, and opts.cls is a class
     for the drawer. Every other drawer opens as before. */
  /* Alex, 2026-12-11, from Hope. A drawer opened from inside another (a puppy from its litter) is
     given opts.from, a function that opens the drawer under it again with fresh data. Save, Cancel,
     Close, Escape and removing the record then go back one level with drawerBack(), to the drawer
     under it at the place it was scrolled to, or to the page when it was opened from the page. A
     drawer that redraws itself (a photo added, the puppy saved as new) stays on the same level. */
  /* Alex, 2026-12-23, from Hope and Mary. opts.over opens a drawer on top of one with unsaved work, such
     as Add a mom over a new puppy. The drawer underneath is set aside whole rather than opened again,
     so everything typed, every held document and every file waiting to upload is there on return. Its
     onReturn, when it has one, runs then. */
  var drawerStack = [], drawerReturn = null;
  function openDrawer(title, bodyHtml, onReady, opts) {
    opts = opts || {};
    // Alex, 2026-10-31. A panel that redraws itself after a change (a photo moved, a note added)
    // keeps its scroll place, skips the slide-in and leaves the focus alone, so nothing jumps.
    var old = $('#drawer'), again = !!old && old.getAttribute('aria-label') === title;
    var keepTop = again ? $('.drawer-body', old).scrollTop : 0, keepFocus = lastFocus;
    var back = drawerReturn && Date.now() - drawerReturn.at < 20000 ? drawerReturn : null;
    drawerReturn = null;
    if (back) { again = true; keepTop = back.top; keepFocus = back.focus; }
    else if (opts.over && old) {
      again = false;
      drawerStack.push({ node: old, scrim: $('#scrim'), top: $('.drawer-body', old).scrollTop, focus: lastFocus, at: document.activeElement });
      lastFocus = null;
    }
    else if (opts.from && old && !again) drawerStack.push({ reopen: opts.from, top: $('.drawer-body', old).scrollTop, focus: lastFocus });
    else if (!old) drawerStack = [];
    if (again) lastFocus = null;
    removeDrawer();
    lastFocus = again ? keepFocus : document.activeElement;
    var scrim = document.createElement('div'); scrim.className = 'scrim'; scrim.id = 'scrim';
    var d = document.createElement('aside'); d.className = 'drawer' + (opts.cls ? ' ' + opts.cls : ''); d.id = 'drawer';
    d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-label', title);
    d.innerHTML = (opts.head ? '<div class="drawer-head dh">' + opts.head + '</div>'
      : '<div class="drawer-head"><h2>' + esc(title) + '</h2><button class="btn btn-quiet" data-close aria-label="Close">Close</button></div>') +
      '<div class="drawer-body">' + bodyHtml + '</div>' + (opts.foot ? '<div class="drawer-foot">' + opts.foot + '</div>' : '');
    if (bodyHtml.indexOf(SPLIT) >= 0) { d.classList.add('wide'); splitColumns($('.drawer-body', d)); }
    document.body.appendChild(scrim); document.body.appendChild(d);
    scrim.addEventListener('click', leaveDrawer);
    $$('[data-close]', d).forEach(function (c) { c.addEventListener('click', leaveDrawer); });
    if (again) { d.classList.add('no-anim'); $('.drawer-body', d).scrollTop = keepTop; }
    else { var first = $('input, select, textarea, button:not([data-close])', d); if (first) first.focus(); }
    if (onReady) onReady(d);
    if (again) $('.drawer-body', d).scrollTop = keepTop;
  }
  function removeDrawer() {
    var d = $('#drawer'), s = $('#scrim');
    if (d) d.remove(); if (s) s.remove();
    if (lastFocus && lastFocus.focus && document.body.contains(lastFocus)) lastFocus.focus();
  }
  /* Closes every drawer, as moving to another screen does. */
  function closeDrawer() { drawerStack = []; drawerReturn = null; removeDrawer(); }
  /* One level back: the drawer underneath, opened again with fresh data, or the page. */
  function drawerBack() {
    var e = drawerStack.pop();
    if (!e) return closeDrawer();
    if (e.node) {
      lastFocus = null; removeDrawer();
      e.node.classList.add('no-anim');
      document.body.appendChild(e.scrim); document.body.appendChild(e.node);
      $('.drawer-body', e.node).scrollTop = e.top;
      lastFocus = e.focus;
      if (e.at && e.node.contains(e.at)) e.at.focus({ preventScroll: true });
      if (e.node.onReturn) e.node.onReturn();
      return;
    }
    drawerReturn = { at: Date.now(), top: e.top, focus: e.focus };
    try { Promise.resolve(e.reopen()).catch(function () { closeDrawer(); }); } catch (err) { closeDrawer(); }
  }

  /* Close, Cancel, Escape or a press beside the drawer. A mom or dad being saved over a puppy is let
     finish first, so it cannot be left half way. */
  function leaveDrawer() {
    var top = drawerStack[drawerStack.length - 1], f = $('#drawer form');
    if (top && top.node && f && f.saving) return;
    drawerBack();
  }

  /* Alex, 2026-12-06, from the puppy editor Amber approved on December 3, 2026. Each part of a
     record sits in a panel with its heading on a tinted band and its actions at the band's right. */
  function pn(title, body, right, cls, id) {
    return '<section class="pn' + (cls ? ' ' + cls : '') + '"' + (id ? ' id="' + id + '"' : '') + '><div class="pn-hd"><h3>' + title + '</h3>' + (right || '') + '</div>' +
      '<div class="pn-bd">' + body + '</div></section>';
  }
  function pnCount(n) { return '<span class="pn-n">' + n + '</span>'; }
  var PN_SP = '<span class="pn-sp"></span>';
  /* One menu per photo or document, behind a button with three dots. The items keep their own
     data attributes, so the handlers that already find them still do. */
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
      if (open) { var first = m.querySelector('button:not([disabled]), a'); if (first) first.focus(); }
      return;
    }
    // A menu item has already run its own handler by the time the click reaches here.
    closeMenus(null);
    var all = t.closest('[data-ph-all]');
    if (all) {
      var ps = all.closest('.ph-sec'), on = !ps.classList.contains('ph-all');
      ps.classList.toggle('ph-all', on); photoAll[ps.dataset.pid || ''] = on;
      all.textContent = on ? 'Show fewer' : 'Show all ' + all.dataset.n;
      return;
    }
    var rules = t.closest('[data-rules]');
    if (rules) {
      var box = $('#' + rules.getAttribute('aria-controls'));
      if (box) { box.hidden = !box.hidden; rules.setAttribute('aria-expanded', String(!box.hidden)); }
      return;
    }
    var sel = t.closest('[data-select]');
    if (sel) {
      var sec = sel.closest('.ph-sec'), picking = !sec.classList.contains('selecting');
      sec.classList.toggle('selecting', picking); sel.setAttribute('aria-pressed', String(picking));
      sel.textContent = picking ? 'Done' : 'Select';
      var bar = $('.photo-batch', sec); if (bar) bar.hidden = !picking;
      if (!picking) $$('[data-pick]', sec).forEach(function (c) { if (c.checked) { c.checked = false; c.dispatchEvent(new Event('change')); } });
    }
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
  // A dialog over the drawer (Tap the face, a confirmation) takes its own Escape.
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !$('dialog[open]')) { if (tour) closeTour(); else if ($('#drawer')) leaveDrawer(); } });

  /* Alex, 2026-11-01. The breeder walkthrough (walkthrough.js) in a panel over the portal. It opens by
     itself the first time a person is in an approved kennel, as its main contact or anyone managing
     it, and from Help or the Overview at any time. Closing it, skipping it or reaching the end is
     recorded for this person and kennel, so it does not open by itself there again. */
  var tour = null, tourAuto = false;
  function loadWalkthrough() {
    if (window.PCWalkthrough) return Promise.resolve();
    return new Promise(function (ok, fail) {
      var l = document.createElement('link'); l.rel = 'stylesheet'; l.href = '/walkthrough.css?v=3'; document.head.appendChild(l);
      var sc = document.createElement('script'); sc.src = '/walkthrough.js?v=6'; sc.onload = ok; sc.onerror = fail; document.head.appendChild(sc);
    });
  }
  function openTour(first) {
    if (tour) return;
    tour = { pending: true };
    loadWalkthrough().then(function () {
      var scrim = document.createElement('div'); scrim.className = 'scrim tour-scrim';
      var d = document.createElement('aside'); d.className = 'tour'; d.id = 'tour'; d.tabIndex = -1;
      d.setAttribute('role', 'dialog'); d.setAttribute('aria-modal', 'true'); d.setAttribute('aria-labelledby', 'tour-title');
      d.innerHTML = '<div class="tour-head"><div><h2 id="tour-title">' + (first ? 'Welcome to the breeder portal' : 'How listing works') + '</h2>' +
        '<p class="muted small">A three-minute look at listing a litter, from the mom and dad to paying to list.' + (first ? ' You can watch it again any time under Help.' : '') + '</p></div>' +
        '<button class="btn' + (first ? ' btn-quiet' : '') + '" type="button" id="tour-close">' + (first ? 'Skip for now' : 'Close') + '</button></div><div class="tour-body"></div>';
      document.body.appendChild(scrim); document.body.appendChild(d);
      var close = $('#tour-close', d);
      close.addEventListener('click', closeTour);
      var player = PCWalkthrough.mount($('.tour-body', d), {
        logo: '/logo-white.webp?v=1', keyTarget: d,
        onEnd: function () { if (first) { close.textContent = 'Get started'; close.className = 'btn btn-primary'; } }
      });
      tour = { el: d, scrim: scrim, player: player, focus: document.activeElement };
      d.focus();
    }).catch(function () { tour = null; toast('The walkthrough did not load. Please try again.'); });
  }
  function closeTour() {
    if (!tour || tour.pending) return;
    var t = tour; tour = null;
    t.player.destroy(); t.el.remove(); t.scrim.remove();
    if (state.me && state.me.walkthrough) { state.me.walkthrough = false; api('POST', '/api/walkthrough/seen', {}).catch(function () { /* it opens again next time */ }); }
    if (t.focus && t.focus.focus) t.focus.focus();
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-tour]');
    if (b) { e.preventDefault(); openTour(false); }
  });
  // Workplan A12. Add a photo and Relist, wherever the banner or a standing line shows them. Add a
  // photo opens the puppy at its photos, the same place the reminder emails link to.
  document.addEventListener('click', function (e) {
    var ph = e.target.closest && e.target.closest('[data-photos]');
    if (ph) {
      var target = '#/litters?photos=' + ph.dataset.photos;
      if (location.hash === target) render(); else location.hash = target;
      return;
    }
    var b = e.target.closest && e.target.closest('[data-relist], [data-checkout]');
    if (!b) return;
    b.disabled = true;
    var ids = b.dataset.checkout ? b.dataset.checkout.split(',') : [b.dataset.relist];
    // Subscription plans. With room on the plan the puppies go live with no checkout.
    if (planRoom(ids.length)) {
      api('POST', '/api/listings/plan', { puppy_ids: ids }).then(function (r) { state.listings = null; toast(planListed(r)); render(); })
        .catch(function (err) { b.disabled = false; toast(err.message); });
      return;
    }
    api('POST', '/api/checkouts', { puppy_ids: ids }).then(function (r) { location.href = r.url; })
      .catch(function (err) { b.disabled = false; toast(err.message); });
  });
  /* Subscription plans (lib/plans.js). The kennel's plan when it can list n more puppies with no
     checkout, from the listings the screen already loaded. */
  function planRoom(n) {
    if ((state.listings || {}).list_free) return state.listings;
    var p = (state.listings || {}).plan;
    return p && p.plan && !p.reason && p.room >= (n || 1) ? p : null;
  }
  /* How a listing with no checkout reads: free where Puppy Connection lists the kennel free, or on its plan. */
  function noFee() { return (state.listings || {}).list_free ? ' free' : ' on your plan'; }
  function planListed(r) {
    if (r.free) return (r.listed === 1 ? '1 puppy is listed. It appears' : r.listed + ' puppies are listed. They appear') + ' on the site within a few minutes.';
    return (r.listed === 1 ? '1 puppy is' : r.listed + ' puppies are') + ' listed on your plan, ' + r.in_use + ' of ' + r.limit + ' places in use. ' +
      (r.listed === 1 ? 'It appears' : 'They appear') + ' on the site within a few minutes.';
  }
  /* The words on a button that lists n puppies: on the plan when it has room, or the single listing price. */
  function listWords(n, name) {
    var L = state.listings || {};
    var what = n === 1 ? (name || '') : n === 2 ? 'both' : 'all ' + n;
    if (planRoom(n)) return 'List ' + (what || 'it') + noFee();
    return 'Pay ' + money(n * L.fee_cents) + ' to list' + (what ? ' ' + what : '');
  }
  /* Where the plan stands, for the screens that list: the counter, a failed card, or the limit with the
     single listing and the next plan up. */
  /* For a breeder with no plan, one line that says a plan exists and where it is (Alex, 2026-12-24).
     The Overview steps and the Pay to list screen spoke only of the single listing. */
  function planOffer() {
    var f = (state.config || {}).plan_from, p = (state.listings || {}).plan;
    if (!f || (p && p.plan) || (state.listings || {}).list_free) return '';
    return 'Listing several puppies? A monthly plan starts at ' + esc(money(f.price_cents)) + ' a month for up to ' + f.limit + ' puppies. <a href="#/plan">See the plans</a>.';
  }
  function planLine() {
    var p = (state.listings || {}).plan, L = state.listings || {};
    if (L.list_free) return '<p class="notice notice-ok">Puppy Connection lists your puppies free, so there is nothing to pay.</p>';
    if (!p || !p.plan) return planOffer() ? '<p class="notice">' + planOffer() + '</p>' : '';
    var count = '<b>' + esc(p.plan.name) + ' plan, up to ' + p.limit + ' puppies.</b> ' + p.in_use + ' of ' + p.limit + ' places in use.';
    if (p.reason === 'past_due') return '<p class="notice notice-alert">' + count + ' The last plan payment did not go through, so new plan listings are paused. <a href="#/plan">Update your card</a>. Your listings stay on the site.</p>';
    if (p.room <= 0) return '<p class="notice">' + count + ' Every place is in use, so an extra puppy is ' + esc(money(L.fee_cents)) + ' as a single listing. Marking a puppy placed frees a place. <a href="#/plan">See when the next plan up costs less</a>.</p>';
    return '<p class="notice notice-ok">' + count + ' A puppy lists with no checkout while the plan has room.</p>';
  }

  // ------------------------------------------------------------ sign in
  /* Launch workplan A26. A password, with an authenticator app if the person set one up, or Google.
     Email carries only new-account confirmations, invitations and password links, never a way in.
     mode is signin, code (the authenticator step, with its ticket), forgot, signup or sent. */
  var GOOGLE_SVG = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 48 48"><path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9 3.6l6.7-6.7C35.6 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.7 13.3l7.8 6.1C12.4 13.6 17.7 9.5 24 9.5z"/><path fill="#4285F4" d="M46.1 24.6c0-1.6-.1-3.1-.4-4.6H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.5 5.8c4.4-4 6.8-10 6.8-17.1z"/><path fill="#FBBC05" d="M10.5 28.6c-.5-1.4-.7-2.9-.7-4.6s.3-3.2.7-4.6l-7.8-6.1C1 16.6 0 20.2 0 24s1 7.4 2.7 10.7l7.8-6.1z"/><path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.5-5.8c-2.1 1.4-4.8 2.3-8.4 2.3-6.3 0-11.6-4.1-13.5-9.9l-7.8 6.1C6.6 42.6 14.6 48 24 48z"/></svg>';
  function renderSignIn(mode, extra) {
    mode = mode || 'signin'; extra = extra || {};
    document.body.className = 'plain';
    var c = state.config || {};
    var mailbox = c.mailbox ? (c.notices ? '<p class="sim-flag">This is the test version, so nothing is really emailed. <a href="/dev/mail">Open the test mailbox</a> to find the link.</p>'
      : '<p class="muted small">Email delivery is not switched on yet, so the link is waiting in the <a href="/dev/mail">portal mailbox</a>.</p>') : '';
    var body;
    if (mode === 'sent') {
      body = '<h1>Check your email</h1><p>' + esc(extra.message) + '</p>' + mailbox + '<p class="muted small"><a href="/" data-mode="signin">Back to sign in</a></p>';
    } else if (mode === 'code') {
      body = '<h1>Enter your code</h1><p>Open your authenticator app and type the six numbers it shows for Puppy Connection.</p>' +
        '<form id="codeform" novalidate><div class="field"><label for="code">Authenticator code</label>' +
        '<input id="code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="12" required class="code-input"></div>' +
        '<button class="btn btn-primary" type="submit">Sign in</button></form>' +
        '<p class="muted small">Lost your phone? Type one of your recovery codes in the same box. Each one works once. If you have none left, contact Puppy Connection to reset your authenticator.</p>' +
        '<p class="muted small"><a href="/" data-mode="signin">Start again</a></p>';
    } else if (mode === 'forgot') {
      body = '<h1>Set a password</h1><p>Enter the email address you sign in with. We will email you a link to set a new password. If you list with us already but have never had a password, this sets your first one.</p>' +
        '<form id="forgot" novalidate><div class="field"><label for="email">Email</label><input id="email" name="email" type="email" autocomplete="email" required value="' + esc(extra.email || '') + '"></div>' +
        '<button class="btn btn-primary" type="submit">Email me a link</button></form>' +
        '<p class="muted small"><a href="/" data-mode="signin">Back to sign in</a></p>';
    } else if (mode === 'signup') {
      body = '<h1>List with Puppy Connection</h1><p>Enter your email and business name. We will email you a link to confirm the address, and then you choose your password.</p>' +
        '<form id="signup" novalidate><div class="field"><label for="email">Email</label><input id="email" name="email" type="email" autocomplete="email" required value="' + esc(extra.email || '') + '"></div>' +
        '<div class="field"><label for="bn">Business name</label><input id="bn" name="business_name" type="text" autocomplete="organization"></div>' +
        (c.turnstile_site_key ? '<div class="field"><div class="cf-turnstile" data-sitekey="' + esc(c.turnstile_site_key) + '" data-action="auth"></div></div>' : '') +
        '<button class="btn btn-primary" type="submit">Create my account</button></form>' +
        '<p class="small" id="have-account" style="margin-top:.9rem">Already have an account? <a href="/" data-mode="signin">Sign in</a></p>';
    } else {
      body = '<h1>Breeder portal</h1><p>List your litters and puppies on Puppy Connection.</p>' +
        (/google=failed/.test(location.search) ? '<p class="notice notice-alert">Google sign-in did not go through. Please try again, or use your email and password below.</p>' : '') +
        // The same words as GOOGLE_NO_ACCOUNT in worker.js, with Create an account as a link.
        (/google=unknown/.test(location.search) ? '<p class="notice notice-alert" id="google-unknown">That Google account is not on Puppy Connection yet. To list with us, choose <a href="/" data-mode="signup">Create an account</a> and sign up with your email and a password. If you help run a kennel that already lists with us, ask Puppy Connection or the kennel\'s main contact to invite this address.</p>' : '') +
        (/google=invited/.test(location.search) ? '<p class="notice notice-alert">That address has an invitation waiting. Open the invitation email to add the kennel, then sign in.</p>' : '') +
        (c.google ? '<div id="gsi-button" class="gsi-button" aria-live="polite"></div><a class="btn btn-google" id="google-redirect" href="/auth/google">' + GOOGLE_SVG + 'Continue with Google</a>' +
          '<p class="or"><span>or use your email and password</span></p>' : '') +
        '<form id="signin" novalidate><div class="field"><label for="email">Email</label><input id="email" name="email" type="email" autocomplete="username" required></div>' +
        '<div class="field"><label for="password">Password</label><input id="password" name="password" type="password" autocomplete="current-password" required></div>' +
        '<button class="btn btn-primary" type="submit">Sign in</button></form>' +
        '<p class="small"><a href="/" data-mode="forgot">Forgot password?</a></p>' +
        '<p class="notice small">Already list with us but never set a password? Use <a href="/" data-mode="forgot">Forgot password</a> and we will email you a link to set one.</p>' +
        '<p class="small">New to Puppy Connection? <a href="/" data-mode="signup">Create an account</a></p>' +
        (c.local && c.notices ? '<p class="sim-flag" style="margin-top:1rem">This is the test version. Email is shown in the <a href="/dev/mail">test mailbox</a> and payments use a practice checkout.</p>' : '');
    }
    app.innerHTML = (c.site_origin ? '<a class="plain-site" href="' + esc(c.site_origin) + '/">Visit site</a>' : '') +
      '<main class="plain-card"><div class="plain-mark"><img src="/logo-white.webp?v=1" alt="Puppy Connection" width="420" height="203"></div>' + body +
      '</main><footer class="plain-foot"><a href="/privacy">Privacy</a><a href="/terms">Listing terms</a></footer>';
    $$('[data-mode]').forEach(function (a) {
      a.addEventListener('click', function (e) { e.preventDefault(); var em = $('#email'); renderSignIn(a.dataset.mode, { email: em ? em.value : '' }); });
    });
    var signedIn = function () { location.hash = '#/'; location.reload(); };
    var cf = $('#codeform');
    if (cf) {
      $('#code', cf).focus();
      cf.addEventListener('submit', function (e) {
        e.preventDefault();
        var b = $('button[type=submit]', cf); b.disabled = true;
        api('POST', '/auth/totp', { ticket: extra.ticket, code: $('#code', cf).value })
          .then(function (r) {
            if (r && r.recovery_left != null) { try { sessionStorage.setItem('pc-recovery-left', String(r.recovery_left)); } catch (x) { /* storage off */ } }
            signedIn();
          })
          .catch(function (err) { b.disabled = false; showError(cf, err); });
      });
    }
    if (c.google && mode === 'signin') startGoogle();
    if (mode === 'signup' && c.turnstile_site_key && !window.turnstile) {
      var s = document.createElement('script'); s.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js'; s.async = true; document.head.appendChild(s);
    }
    var f = $('#signin');
    if (f) f.addEventListener('submit', function (e) {
      e.preventDefault();
      var d = formData(f);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email || '')) return showError(f, new Error('Enter a valid email address.'));
      if (!d.password) return showError(f, new Error('Enter your password.'));
      var btn = $('button[type=submit]', f); btn.disabled = true;
      api('POST', '/auth/password', { email: d.email, password: d.password })
        .then(function (r) { if (r && r.need_code) renderSignIn('code', { ticket: r.ticket }); else signedIn(); })
        .catch(function (err) { btn.disabled = false; showError(f, err); });
    });
    var fg = $('#forgot');
    if (fg) fg.addEventListener('submit', function (e) {
      e.preventDefault();
      var d = formData(fg);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email || '')) return showError(fg, new Error('Enter a valid email address.'));
      var btn = $('button[type=submit]', fg); btn.disabled = true;
      api('POST', '/auth/forgot', { email: d.email }).then(function (r) { renderSignIn('sent', { message: r.message }); })
        .catch(function (err) { btn.disabled = false; showError(fg, err); });
    });
    var su = $('#signup');
    if (su) su.addEventListener('submit', function (e) {
      e.preventDefault();
      var d = formData(su);
      var tok = $('[name="cf-turnstile-response"]', su);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email || '')) return showError(su, new Error('Enter a valid email address.'));
      var btn = $('button[type=submit]', su); btn.disabled = true;
      api('POST', '/auth/signup', { email: d.email, business_name: d.business_name, turnstile_token: tok ? tok.value : '' })
        .then(function (r) { renderSignIn('sent', { message: r.message }); })
        .catch(function (err) { btn.disabled = false; showError(su, err); });
    });
  }

  /* Google's own library shows One Tap ("Continue as Alex") and its standard button on this
     page, so a breeder signs in without leaving it. If the library cannot load, the plain
     redirect button below it is what they see and use. */
  function startGoogle() {
    api('GET', '/auth/google/nonce').then(function (g) {
      function ready() {
        if (!window.google || !google.accounts || !google.accounts.id) return;
        google.accounts.id.initialize({
          client_id: g.client_id, nonce: g.nonce, context: 'signin', ux_mode: 'popup',
          use_fedcm_for_prompt: true, itp_support: true, cancel_on_tap_outside: true,
          callback: function (resp) {
            api('POST', '/auth/google/onetap', { credential: resp.credential })
              .then(function () { location.hash = '#/'; location.reload(); })
              .catch(function (err) { var f = $('#signin'); if (f) showError(f, err); });
          },
        });
        var box = $('#gsi-button');
        if (box) {
          // The box is display:none while empty, so its own width reads 0. Size the button to
          // the form beside it, or a 400 px button pushes the card past a phone screen.
          var form = $('#signin');
          var w = Math.max(200, Math.min((form && form.clientWidth) || box.clientWidth || 400, 400));
          google.accounts.id.renderButton(box, { type: 'standard', theme: 'outline', size: 'large', text: 'continue_with', shape: 'rectangular', logo_alignment: 'left', width: w });
          var fallback = $('#google-redirect'); if (fallback) fallback.hidden = true;
        }
        google.accounts.id.prompt();
      }
      if (window.google && window.google.accounts) return ready();
      var s = document.createElement('script'); s.src = 'https://accounts.google.com/gsi/client'; s.async = true; s.onload = ready;
      document.head.appendChild(s);
    }).catch(function () { /* the redirect button stays */ });
  }

  // ------------------------------------------------------------ shell
  // A pending or declined breeder sees only the screens that work for them (plan P1.5).
  function nav(me) {
    var status = me.status;
    var listing = [['', 'Overview'], ['litters', 'Litters and puppies'], ['parents', 'Moms and dads'], ['pay', 'Pay to list'], ['stats', 'Views and clicks']];
    // Subscription plans, once the plan prices are set (lib/plans.js).
    if ((state.config || {}).plans) listing.splice(4, 0, ['plan', 'Plan']);
    var account = [['profile', 'Profile'], ['payments', 'Payments'], ['account', 'Account'], ['help', 'Help']];
    // Alex, 2026-11-09. A kennel added in the portal drafts its listings while it waits, with no paying yet.
    if (status === 'pending' && me.drafts_ok) return [['Your listings', listing.slice(0, 3)], ['Account', [['profile', 'Profile'], ['account', 'Account'], ['help', 'Help']]]];
    if (status === 'pending') return [['Getting started', [['', 'Overview'], ['profile', 'Profile']]], ['Account', [['account', 'Account'], ['help', 'Help']]]];
    if (status === 'declined') return [['Account', [['', 'Overview'], ['account', 'Account'], ['help', 'Help']]]];
    return [['Your listings', listing], ['Account', account]];
  }
  // The screens each status may open. Anything else goes back to the overview.
  var OPEN_TO = { pending: ['', 'profile', 'account', 'help', 'add-kennel'], declined: ['', 'account', 'help', 'add-kennel'] };
  var DRAFTS_OPEN_TO = ['', 'profile', 'litters', 'parents', 'account', 'help', 'add-kennel'];
  // Whether this kennel's parents, litters and puppies can be changed: approved, or added in the portal and waiting.
  function drafting(me) { return me.status === 'approved' || (me.status === 'pending' && !!me.drafts_ok); }

  function statusPill(s) {
    return { pending: '<span class="pill pill-warn">Waiting for approval</span>', approved: '<span class="pill pill-ok">Approved</span>',
      suspended: '<span class="pill pill-alert">Paused</span>', declined: '<span class="pill pill-alert">Not approved</span>' }[s] || '';
  }

  // Below 860px the menu folds behind a Menu button (Alex, 2026-10-19). The rail is redrawn on every screen, so it closes on its own.
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('.menu-btn'); if (!b) return;
    b.setAttribute('aria-expanded', String(b.closest('.rail').classList.toggle('open')));
  });

  // Each kennel posts to Choose a kennel, which checks the person is on it and opens it. Without the
  // list (an older Worker) the button still goes to the Choose a kennel page.
  function kennelMenu(me) {
    if (!me.kennels || !me.kennels.length) return '<a class="btn btn-sm" id="switch-kennel" href="/choose">Switch kennel</a>';
    return '<details class="kennel-menu"><summary class="btn btn-sm" id="switch-kennel">Switch kennel</summary><ul role="list">' +
      me.kennels.map(function (k) {
        var here = k.id === me.id;
        return '<li><form method="post" action="/choose"><input type="hidden" name="kennel" value="' + esc(k.id) + '">' +
          '<button type="submit"' + (here ? ' class="is-here" aria-current="true" disabled' : '') + '><b>' + esc(k.name || 'A kennel with no name yet') + '</b>' +
          '<span>' + (here ? 'Open now' : esc(k.status_label || '')) + '</span></button></form></li>';
      }).join('') + (me.can_add_kennel ? '<li class="add-kennel"><a href="#/add-kennel"><b>Add a kennel</b><span>Puppy Connection approves it before it shows on the site</span></a></li>' : '') + '</ul></details>';
  }
  // A press outside the open list, or Escape, closes it.
  document.addEventListener('click', function (e) {
    var open = document.querySelector('.kennel-menu[open]');
    if (open && !open.contains(e.target)) open.removeAttribute('open');
  });
  document.addEventListener('keydown', function (e) {
    var open = e.key === 'Escape' && document.querySelector('.kennel-menu[open]');
    if (open) { open.removeAttribute('open'); open.querySelector('summary').focus(); }
  });

  // Alex, 2026-11-11. Remove sits at the end of a drawer, apart from Save (Square's item editor keeps
  // Delete at the bottom of the form). The button keeps its id, so the drawer's handler still finds it.
  function dangerZone(id, label) {
    return '<div class="danger-zone"><button class="btn btn-danger" type="button" id="' + id + '">' + esc(label) + '</button></div>';
  }
  // Alex, 2026-11-11. The phone menu (mobile review, app/docs/batch-2026-11-11-mobile-review.md).
  // The kennel and its status head the menu, and the top bar's links sit at its foot, so on a phone
  // the top of every screen is the logo and the Menu button. Both show only below 860px.
  function navWho(me) {
    return '<div class="nav-who"><b>' + esc(me.profile.business_name || me.email) + '</b>' + statusPill(me.status) + '</div>';
  }
  function navFoot(me) {
    var cfg = state.config || {};
    return '<div class="nav-foot">' +
      (me.site_url ? '<a href="' + esc(me.site_url) + '" target="_blank" rel="noopener">View on the site</a>' : '') +
      (cfg.site_origin ? '<a href="' + esc(cfg.site_origin) + '/">Visit site</a>' : '') +
      (me.kennel_count > 1 && !me.operator ? '<a href="/choose">Switch kennel</a>' : '') +
      (me.can_add_kennel ? '<a href="#/add-kennel">Add a kennel</a>' : '') +
      '<button type="button" data-signout>Sign out</button></div>';
  }
  shell.signout = function (e) { if (e.target.closest && e.target.closest('[data-signout]')) endSession(); };
  document.addEventListener('click', shell.signout);

  function shell(inner, narrow) {
    // The same screen drawn again after a save keeps the page where it was (Alex, 2026-10-31).
    var keepY = shell.lastRoute === state.route ? window.scrollY : 0;
    shell.lastRoute = state.route;
    if (keepY) requestAnimationFrame(function () { window.scrollTo(0, keepY); });
    document.body.className = '';
    var me = state.me;
    var route = state.route.split('?')[0];
    var here = ''; nav(me).forEach(function (g) { g[1].forEach(function (n) { if (n[0] === route) here = n[1]; }); });
    var foot = { pending: me.profile_submitted_at ? ['Waiting for approval', 'Puppy Connection will email you'] : ['Signing up', 'Finish your profile to submit'],
      approved: ['Approved', 'You can list and pay'], suspended: ['Paused', 'Changes and payments are on hold'], declined: ['Not approved', 'Reply to the email you received'] }[me.status] || ['', ''];
    app.innerHTML = '<div class="app"><aside class="rail" aria-label="Main menu">' +
      '<div class="rail-head"><a href="#/" aria-label="Puppy Connection breeder portal, overview"><img src="/logo-white.webp?v=1" alt="Puppy Connection" width="420" height="203"></a><span class="role">Breeder portal</span>' + '<button class="menu-btn" type="button" aria-expanded="false" aria-controls="nav"><span class="menu-ico" aria-hidden="true"></span>Menu</button>' + '</div>' +
      // Alex, 2026-11-11. On a phone the menu is one column of sections that start closed, and the
      // section holding this screen opens by itself (pcNavSections in navmenu.js).
      '<nav class="nav" id="nav">' + navWho(me) + pcNavSections(nav(me).map(function (g) {
        return [g[0], g[1].map(function (n) { return { href: '#/' + n[0], label: n[1], on: route === n[0] }; })];
      })) + (me.status === 'pending' ? '<p class="nav-note">' + (me.drafts_ok ? 'You can prepare litters, puppies and parents now. Paying and the site open once Puppy Connection approves this kennel.' : 'Litters, puppies and payments open once Puppy Connection approves your account.') + '</p>' : '') + navFoot(me) + '</nav>' +
      '<div class="rail-foot"><span class="dot' + (me.status === 'approved' ? '' : ' wait') + '"></span><div><b>' + esc(foot[0]) + '</b><span>' + esc(foot[1]) + '</span></div></div></aside>' +
      '<div class="main"><header class="topbar' + (narrow ? ' narrow' : '') + '"><div class="who"><span class="name">' + esc(me.profile.business_name || me.email) + '</span>' + statusPill(me.status) +
      // Plan P2.2. The breeder's own page on the public site, once they are public.
      (me.site_url ? '<a class="btn btn-sm" href="' + esc(me.site_url) + '" target="_blank" rel="noopener">View on the site</a>' : '') +
      // Workplan A11. A quiet way back to the public site, in the same tab.
      ((state.config || {}).site_origin ? '<a class="btn btn-sm btn-quiet" href="' + esc(state.config.site_origin) + '/">Visit site</a>' : '') +
      // Workplan A27. A person on more than one kennel goes back to Choose a kennel from here.
      // Alex, 2026-11-01. Switch kennel opens a list of the person's kennels in place, and picking one opens it.
      (me.kennel_count > 1 && !me.operator ? kennelMenu(me) : '') +
      // Alex, 2026-11-09. With one kennel, Add a kennel stands on its own; with more it sits in Switch kennel.
      (me.can_add_kennel && !(me.kennel_count > 1 && me.kennels && me.kennels.length) ? '<a class="btn btn-sm" id="add-kennel" href="#/add-kennel">Add a kennel</a>' : '') +
      '<button class="btn btn-sm" id="signout">Sign out</button></div></header>' +
      '<main class="work" id="content"><div class="view' + (narrow ? ' view-narrow' : '') + '">' +
      (me.payments_mode === 'sim' && me.test_notices ? '<p class="notice notice-sim">This is the test version. Payments go to a practice checkout and no card is charged, and email appears in the <a href="/dev/mail" target="_blank" rel="noopener">test mailbox</a>.</p>' : '') +
      // Plan P3.4. New listing terms were published since this breeder accepted. Everything
      // stays open, and the banner stays until they accept.
      // Workplan A6. A breeder on the current terms who has not yet confirmed they are the seller
      // gets the same banner and drawer, asking only for that.
      // Alex, 2026-11-05. Only the breeder can accept, so an operator is told where it stands instead.
      (me.terms && me.terms.needs_accept && me.operator ? '<p class="notice terms-banner" id="terms-banner">This kennel has not yet accepted the current listing terms and confirmed it is the seller. The breeder is asked when they sign in.</p>'
        : me.terms && me.terms.needs_accept ? (me.terms.accepted_version === me.terms.version
        ? '<div class="notice terms-banner" id="terms-banner"><p><b>Please confirm you are the seller.</b> Puppy Connection does not sell puppies, so each breeder confirms once that they sell the puppies they list.</p><button class="btn btn-sm btn-gold" id="terms-read">Read and confirm</button></div>'
        // Alex, 2026-11-05. A kennel Puppy Connection added has never accepted any version, so it is asked plainly.
        : !me.terms.accepted_version ? '<div class="notice terms-banner" id="terms-banner"><p><b>Please read the listing terms.</b> Puppy Connection set up your account, so read the listing terms once, accept them and confirm you are the seller.</p><button class="btn btn-sm btn-gold" id="terms-read">Read and accept</button></div>'
        : '<div class="notice terms-banner" id="terms-banner"><p><b>The listing terms have changed.</b> Puppy Connection published a new version' +
        (me.terms.published_at ? ' on ' + esc(day(me.terms.published_at)) : '') + '. Please read it and accept it.</p><button class="btn btn-sm btn-gold" id="terms-read">Read and accept</button></div>') : '') +
      operatorBanner() + nudgeBanner() + photoBanner() + inner + '<footer class="work-foot"><a href="/privacy">Privacy</a><a href="/terms">Listing terms</a></footer></div></main></div></div>';
    $('#signout').addEventListener('click', endSession);
    var oe = $('#operator-end'); if (oe) oe.addEventListener('click', endSession);
    var tl = $('#totp-later');
    if (tl) tl.addEventListener('click', function () {
      api('POST', '/api/account/authenticator/dismiss', {}).then(function () { state.me.authenticator_nudge = false; var n = $('#totp-nudge'); if (n) n.remove(); });
    });
    var left = null; try { left = sessionStorage.getItem('pc-recovery-left'); sessionStorage.removeItem('pc-recovery-left'); } catch (x) { left = null; }
    if (left != null) toast('You signed in with a recovery code. You have ' + left + ' left.');
    var tr = $('#terms-read');
    if (tr) tr.addEventListener('click', termsDrawer);
  }

  /* Workplan A24. An operator's session says so on every screen, with the kennel, the operator and
     End, which ends the session and goes back to the admin. */
  function operatorBanner() {
    var o = state.me.operator;
    if (!o) return '';
    return '<div class="notice operator-banner" id="operator-banner" role="status"><p><b>Managing ' + esc(state.me.profile.business_name || state.me.email) +
      ' for Puppy Connection.</b> Signed in as ' + esc(o.email) + '. Every change here is recorded as yours, acting for this kennel.</p>' +
      '<button class="btn btn-sm" type="button" id="operator-end">End</button></div>';
  }
  function endSession() {
    var o = state.me && state.me.operator;
    api('POST', '/auth/signout', {}).then(function (r) {
      state.me = null;
      if (o && r && r.back) { location.href = r.back; return; }
      location.hash = '#/'; render();
    });
  }
  /* Workplan A26. Recommended, never required. Not now hides it for good, and the Account screen
     always has the set-up. */
  function nudgeBanner() {
    if (!state.me.authenticator_nudge || state.route.split('?')[0] === 'account') return '';
    return '<div class="notice" id="totp-nudge"><p><b>Add an authenticator app to your sign-in.</b> It asks for a six-digit code from your phone after your password, so a stolen password alone cannot open your kennel.</p>' +
      '<div class="btn-row"><a class="btn btn-sm btn-gold" href="#/account">Set it up</a><button class="btn btn-sm btn-quiet" type="button" id="totp-later">Not now</button></div></div>';
  }

  /* Workplan A12 and A14. Every listing that needs a new photo, and by when, at the top of each
     screen once the listings are loaded. A listing stays up while it gets a new photo at least
     every four weeks, and a listing Puppy Connection took offline for its photos is listed too. */
  function needsPhoto() {
    var out = [];
    ((state.listings && state.listings.litters) || []).forEach(function (l) {
      l.puppies.forEach(function (x) {
        if (x.publication_state === 'archived') return;
        if (x.operator_hold && x.hold_kind === 'photos') out.push({ x: x, text: 'taken offline by Puppy Connection until new photos are uploaded.' + (x.hold_reason ? ' ' + x.hold_reason : ''), order: 0 });
        else if (x.schedule && x.schedule.stage === 'warned') out.push({ x: x, text: 'add a new photo' + (x.schedule.by ? ' by ' + day(x.schedule.by) : '') + ' to keep it on the site.', order: 1, by: x.schedule.by });
        else if (x.schedule && x.schedule.stage === 'offline') out.push({ x: x, text: 'off the site. Add a new photo by ' + day(x.schedule.by) + ' and it comes back free.', order: 2, by: x.schedule.by });
      });
    });
    return out.sort(function (a, b) { return a.order - b.order || String(a.by).localeCompare(String(b.by)); });
  }
  function photoBanner() {
    var items = needsPhoto();
    if (!items.length) return '';
    return '<div class="notice photo-banner" id="photo-banner" role="status"><p><b>' + (items.length === 1 ? 'A listing needs a new photo' : items.length + ' listings need a new photo') + '</b></p>' +
      '<ul class="banner-list">' + items.map(function (i) {
        return '<li><span><b>' + esc(i.x.name) + '</b>: ' + esc(i.text) + '</span><button type="button" class="btn btn-sm btn-gold" data-photos="' + esc(i.x.id) + '">Add a photo</button></li>';
      }).join('') + '</ul></div>';
  }

  /* The current listing terms, drawn by the same rule as termsHtml in portal/legal.js. Blank lines
     separate blocks, a REPLACE THIS block is marked, "* " lines are a list and a short line with no
     closing punctuation is a heading. */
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
  // Workplan A6 (Amber and Alex, 2026-10-24). The box a breeder ticks once, with the listing terms.
  function sellerBox() {
    return '<label class="check" for="confirm-seller"><input type="checkbox" id="confirm-seller" name="confirm_seller"> I am the seller of every puppy I list. Puppy Connection does not sell puppies, and each sale is agreed between me and the buyer.</label>';
  }
  function termsDrawer() {
    var t = state.me.terms;
    var onlySeller = t.accepted_version === t.version;
    openDrawer('Listing terms', '<p class="muted small">Version ' + esc(t.version) + (t.published_at ? ', published ' + esc(day(t.published_at)) : '') + (onlySeller ? ', which you accepted' : '') + '.</p>' +
      '<div class="terms-preview">' + termsParas(t.body) + '</div>' +
      '<form id="terms-accept" novalidate>' + (t.seller_confirmed ? '' : sellerBox()) +
      '<div class="btn-row"><button class="btn btn-gold" type="submit">' + (onlySeller ? 'Confirm' : 'I accept these terms') + '</button><button class="btn btn-quiet" type="button" data-later>Not now</button></div></form>',
    function (d) {
      $('[data-later]', d).addEventListener('click', closeDrawer);
      var f = $('#terms-accept', d);
      f.addEventListener('submit', function (e) {
        e.preventDefault();
        var body = { version: t.version };
        if (!t.seller_confirmed) {
          if (!formData(f).confirm_seller) return showError(f, new Error('Tick the box to confirm you are the seller of the puppies you list.'));
          body.confirm_seller = true;
        }
        api('POST', '/api/terms/accept', body).then(function (me2) { state.me = me2; closeDrawer(); toast(onlySeller ? 'Thank you. That is confirmed.' : 'Thank you. The new terms are accepted.'); render(); })
          .catch(function (err) { showError(f, err); });
      });
    });
  }

  // How long a payment lists a puppy, in words. listing_days 0 means it stays up until removed.
  function term(L) { return L.listing_days > 0 ? 'for ' + L.listing_days + ' days' : 'once, and it stays up for as long as you add a new photo at least every four weeks'; }
  function head(title, lede, actions) {
    return '<div class="page-head"><div><h1>' + esc(title) + '</h1>' + (lede ? '<p class="lede">' + lede + '</p>' : '') + '</div>' +
      (actions ? '<div class="head-actions">' + actions + '</div>' : '') + '</div>';
  }
  // Alex, 2026-11-12 (app/docs/batch-2026-11-12-mobile-rows.md). One phone row for every list, the same in
  // the admin: the photo at the height of the lines beside it, the name with the price and state at its
  // right, a second line, and the actions on one line. o.name, o.side, o.sub and o.acts are HTML already
  // escaped. o.photo is { src, w, h, fx, fy }, null for No photo, or left out for a row with no photo.
  function mrow(o) {
    var t = o.square ? 1 : 0.8, ph = '';
    if (o.photo !== undefined) {
      var pos = o.photo && window.pcCropPos ? window.pcCropPos(o.photo.w, o.photo.h, o.photo.fx, o.photo.fy, t) : '';
      ph = '<span class="mrow-ph' + (o.square ? ' ph-sq' : '') + '">' + (o.photo && o.photo.src ? '<img src="' + esc(o.photo.src) + '" alt="" loading="lazy"' + (pos ? ' style="object-position:' + pos + '"' : '') + '>'
        : '<span class="mrow-none">No photo</span>') + '</span>';
    }
    return '<div class="mrow' + (o.acts ? '' : ' no-acts') + (o.photo === undefined ? ' no-ph' : '') + (o.square ? ' is-sq' : '') + '">' + ph +
      '<div class="mrow-1"><span class="mrow-name">' + o.name + '</span>' + (o.side ? '<span class="mrow-side">' + o.side + '</span>' : '') + '</div>' +
      '<div class="mrow-2"' + (o.title ? ' title="' + esc(o.title) + '"' : '') + '>' + (o.sub || '') + '</div>' + (o.acts ? '<div class="mrow-3">' + o.acts + '</div>' : '') + '</div>';
  }
  function empty(title, text, action) {
    return '<div class="empty"><b>' + esc(title) + '</b>' + (text ? '<span>' + esc(text) + '</span>' : '') + (action || '') + '</div>';
  }

  // ------------------------------------------------------------ overview
  function overview() {
    var me = state.me;
    var p = me.profile;
    var filled = !!(p.business_name && (p.public_phone || p.public_email) && p.city && p.state);
    // Alex, 2026-11-09. A kennel added in the portal waits for approval with its listings open as drafts.
    if (me.status === 'pending' && me.drafts_ok) {
      listingsOverview(me, head('Welcome, ' + (p.business_name || 'your new kennel'), 'Puppy Connection is reviewing this kennel.') +
        '<div class="notice" id="added-waiting"><p><b>Waiting for approval.</b> You added this kennel on ' + esc(day(me.profile_submitted_at)) + '. Puppy Connection will email you once it is approved.</p>' +
        '<p>You can save its moms and dads, litters and puppies now. They stay as drafts, and you can pay to list them once it is approved.</p></div>');
      return;
    }
    var html = head('Welcome' + (p.business_name ? ', ' + p.business_name : ''), me.status === 'pending' ? 'Four steps to your first listing. You are on step ' + (me.profile_submitted_at ? 4 : filled ? 3 : 2) + '.' : 'Your listings at a glance.');
    if (me.status === 'pending') {
      var submitted = !!me.profile_submitted_at;
      html += '<div class="card"><h2>Getting listed</h2><ol class="steps">' +
        '<li class="done"><span class="dot">1</span><div><b>Email confirmed</b><div class="muted small">You signed in with ' + esc(me.email) + '.</div></div></li>' +
        '<li class="' + (filled ? 'done' : 'now') + '"><span class="dot">2</span><div><b>Complete your profile</b><div class="muted small">Business name, a phone or email buyers can use, and your town and state.</div>' +
        (filled ? '' : '<a class="btn btn-sm" href="#/profile" style="margin-top:.4rem">Open your profile</a>') + '</div></li>' +
        '<li class="' + (submitted ? 'done' : filled ? 'now' : '') + '"><span class="dot">3</span><div><b>Name a reference, accept the listing terms and submit</b>' +
        (submitted ? '' : '<div class="muted small">One person who can confirm you are a real breeder, such as your veterinarian.</div>') +
        (submitted ? '<div class="muted small">Submitted ' + esc(day(me.profile_submitted_at)) + '.</div>' : filled ? '<a class="btn btn-sm btn-gold" href="#/profile" style="margin-top:.4rem">Submit for approval</a>' : '') + '</div></li>' +
        '<li class="' + (submitted ? 'now' : '') + '"><span class="dot">4</span><div><b>Puppy Connection approves your account</b><div class="muted small">You will get an email, and then you can add litters and puppies.</div></div></li>' +
        '</ol></div>';
      app.innerHTML = ''; shell(html, true); return;
    }
    if (me.status === 'declined') {
      shell(html + '<div class="notice notice-alert"><p><b>Your account was not approved.</b></p><p>If you think this is a mistake, reply to the email you received.</p></div>', true);
      return;
    }
    if (me.status === 'suspended') {
      html += '<div class="notice notice-alert"><p><b>Your account is paused.</b> You can see your listings, but changes and payments are on hold until Puppy Connection reinstates it.</p></div>';
    }
    listingsOverview(me, html);
  }

  // The listings half of the Overview, after the heading and any notice in html.
  function listingsOverview(me, html) {
    loadListings().then(function (L) {
      var all = [];
      L.litters.forEach(function (l) { l.puppies.forEach(function (x) { if (x.publication_state !== 'archived') all.push(x); }); });
      var live = all.filter(function (x) { return x.is_public; }).length;
      var drafts = all.filter(function (x) { return x.publication_state === 'draft'; }).length;
      var ready = all.filter(function (x) { return !x.pay_block; }).length;
      var soon = all.filter(function (x) { return x.is_public && x.expires_at && new Date(x.expires_at) - Date.now() < 7 * 86400000; }).length;
      var placed = all.filter(function (x) { return x.availability === 'placed'; }).length;
      // Amber, 2026-12-09. Drafts that are ready are not on the site, so the Overview says so first and pays from here.
      var due = all.filter(function (x) { return x.publication_state === 'draft' && !x.pay_block; });
      var dueNote = due.length && me.status === 'approved' ? '<div class="litter-pay overview-pay"><p><b>' +
        (due.length === 1 ? esc(due[0].name) + ' is not on the site yet.' : due.length + ' puppies are not on the site yet.') +
        '</b> Families cannot see ' + (due.length === 1 ? 'it' : 'them') + ' until ' + (due.length === 1 ? 'it is' : 'they are') + ' listed.' +
        (due.length > 1 ? ' <a href="#/pay">Choose which to list</a>' : '') + '</p>' +
        '<button type="button" class="btn btn-gold" data-checkout="' + esc(due.map(function (x) { return x.id; }).join(',')) + '">' + esc(listWords(due.length, due[0].name)) + '</button></div>' : '';
      shell(html + dueNote + firstSteps(L, all, live) + '<div class="stats">' +
        '<a class="stat" href="#/litters"><b>' + live + '</b><span>Live on the site</span></a>' +
        '<a class="stat" href="#/litters"><b>' + drafts + '</b><span>Drafts</span></a>' +
        '<a class="stat" href="#/pay"><b>' + ready + '</b><span>Ready to ' + (L.list_free ? 'list' : 'pay for') + '</span></a>' +
        (L.listing_days > 0 ? '<a class="stat" href="#/pay"><b>' + soon + '</b><span>Expiring within a week</span></a>' : '<a class="stat" href="#/litters"><b>' + placed + '</b><span>Placed</span></a>') + '</div>' +
        (live ? '<div class="card"><h2>Next steps</h2><p>Save each new mom and dad under Moms and dads, add the litter and pick them, add each puppy with a price and photos, then ' + (L.list_free ? 'list it free' : 'pay ' + esc(money(L.fee_cents)) + ' per puppy to list it ' + term(L)) + '.</p>' +
        '<div class="btn-row"><a class="btn btn-primary" href="#/litters">Litters and puppies</a>' + (ready ? '<a class="btn btn-gold" href="#/pay">' + (L.list_free ? 'List ' : 'Pay to list ') + ready + '</a>' : '') +
        (me.site_url ? '<a class="btn" href="' + esc(me.site_url) + '" target="_blank" rel="noopener">See your page on the site</a>' : '') + '</div></div>' : ''));
      // Alex, 2026-12-06. The Views and clicks summary is off the Overview for now, and the Views and clicks page keeps the report.
    });
  }

  /* Alex, 2026-11-01. Until a breeder has a puppy on the site, the Overview leads them through the
     order most breeders work: a puppy with its litter, then the mom and dad, which are optional and can
     be added at any point (Alex, 2026-12-23), then paying to list. Each step is ticked from what the
     breeder has saved, and the button is on the next one that listing a puppy needs. */
  function firstSteps(L, all, live) {
    if (live) return '';
    var litters = L.litters.filter(function (l) { return !l.archived_at; });
    var picked = litters.some(function (l) { return l.mom_id && l.dad_id; });
    var priced = all.filter(function (x) { return x.price_cents != null; }).length;
    var steps = [
      { done: priced > 0, title: 'Add a puppy and its litter', text: 'Press Add a puppy, give the litter its breed and dates, and give the puppy its price and at least ' + plural(L.min_photos || 1, 'photo') + '. Add the rest of the litter the same way, or all at once with Add several.', href: '#/litters', btn: 'Litters and puppies' },
      { done: picked, title: 'Add the mom and the dad', text: 'Optional. Press Add a mom or Add a dad beside the litter, or save them at any time under Moms and dads. Families see both parents on every puppy page.' },
      { done: false, title: L.list_free ? 'List your puppies' : 'Pay to list', text: L.list_free ? 'Puppy Connection lists your puppies free, so there is nothing to pay.' : 'Pay ' + money(L.fee_cents) + ' per puppy to list it ' + term(L) + '. Finish the litter first and pay for all its puppies together.', href: '#/pay', btn: L.list_free ? 'List them' : 'Pay to list', more: planOffer() },
    ];
    var now = priced > 0 ? 2 : 0;
    return '<div class="card"><h2>Your first listing</h2><ol class="steps">' + steps.map(function (s, i) {
      return '<li class="' + (s.done ? 'done' : i === now ? 'now' : '') + '"><span class="dot">' + (i + 1) + '</span><div><b>' + esc(s.title) + '</b>' +
        '<div class="muted small">' + esc(s.text) + (s.more ? ' ' + s.more : '') + '</div>' +
        (i === now ? '<a class="btn btn-sm' + (i === 2 ? ' btn-gold' : '') + '" href="' + s.href + '" style="margin-top:.4rem">' + esc(s.btn) + '</a>' : '') + '</div></li>';
    }).join('') + '</ol><p class="small" style="margin:.6rem 0 0"><a href="#/help" data-tour>See how it works, in three minutes</a></p></div>';
  }

  // ------------------------------------------------------------ profile
  /* Workplan A13 (Amber, 2026-10-19). One reference who can confirm the breeder is real, asked for
     before the account is submitted for approval. Only Puppy Connection sees it. */
  function referenceFieldsHtml(me) {
    var r = me.reference || {};
    var roles = me.reference_roles || {};
    return '<fieldset class="reference"><legend>Your reference</legend>' +
      '<p class="hint">Name one person who can confirm you are a real breeder: an AKC representative, a board member of your local animal welfare council (such as ICAW), another respected breeder, or your veterinarian. Only Puppy Connection sees this.</p>' +
      '<div class="field"><label for="r-role">Who they are</label><select id="r-role" name="ref_role" required><option value="">Choose one</option>' +
      Object.keys(roles).map(function (k) { return '<option value="' + esc(k) + '"' + (r.role === k ? ' selected' : '') + '>' + esc(roles[k]) + '</option>'; }).join('') + '</select></div>' +
      '<div class="grid-2"><div class="field"><label for="r-name">Their name</label><input id="r-name" name="ref_name" type="text" autocomplete="off" required value="' + esc(r.name || '') + '"></div>' +
      '<div class="field"><label for="r-contact">Their phone or email</label><input id="r-contact" name="ref_contact" type="text" autocomplete="off" required value="' + esc(r.contact || '') + '"></div></div></fieldset>';
  }
  function referenceBody(d) { return { name: d.ref_name, role: d.ref_role, contact: d.ref_contact }; }

  function profile() {
    var me = state.me, p = me.profile;
    var editable = me.status === 'pending' || me.status === 'approved';
    var dis = editable ? '' : ' disabled';
    function f(name, label, type, hint, attrs) {
      return '<div class="field"><label for="f-' + name + '">' + esc(label) + '</label><input id="f-' + name + '" name="' + name + '" type="' + (type || 'text') + '" value="' + esc(p[name] || '') + '"' + dis + (attrs || '') + '>' + (hint ? '<div class="hint">' + esc(hint) + '</div>' : '') + '</div>';
    }
    var html = head('Your profile', 'This is what buyers see on your breeder page. Your sign-in email (' + esc(me.email) + ') stays private.' + (me.site_url ? ' Changes show on your page within a few minutes.' : '')) +
      '<form id="profile" class="card" novalidate><input type="hidden" name="version" value="' + esc(p.version) + '">' +
      f('business_name', 'Business name', 'text', null, ' required') +
      '<div class="grid-2">' + f('public_phone', 'Phone buyers can call', 'tel') + f('public_email', 'Email buyers can write to', 'email') + '</div>' +
      '<div class="grid-2">' + f('city', 'Town or city') + f('state', 'State') + '</div>' +
      '<p class="hint" style="margin-top:-.4rem">Town and state only. Your street address is never shown.</p>' +
      f('website_url', 'Your website', 'url', 'Optional. Starts with https://') +
      f('contact_name', 'Contact name', 'text', 'Private, for Puppy Connection only.') +
      '<div class="field"><label for="f-description">About your kennel</label><textarea id="f-description" name="description"' + dis + '>' + esc(p.description || '') + '</textarea><div class="hint">A few short paragraphs. Leave a blank line between them.</div></div>' +
      (editable ? '<button class="btn btn-primary" type="submit">Save profile</button>' : '') + '</form>' +
      '<div id="extras-slot"></div><div id="guarantee-slot"></div>';
    if (me.status === 'pending' && !me.profile_submitted_at) {
      html += '<form id="submit" class="card" novalidate><h2>Submit for approval</h2>' + referenceFieldsHtml(me) +
        // Plan P3.4. The current terms, as published on the admin's Terms screen.
        '<div class="terms-preview">' + termsParas(me.terms ? me.terms.body : '') + '</div>' +
        '<p class="hint">Version ' + esc(me.terms_version) + '. <a href="/terms" target="_blank" rel="noopener">Open the listing terms page</a>.</p>' +
        '<label class="check" for="accept-terms"><input type="checkbox" id="accept-terms" name="accept_terms"> I have read and accept the <a href="/terms" target="_blank" rel="noopener">listing terms</a>.</label>' +
        (me.seller_confirmed_at ? '' : sellerBox()) +
        '<div class="btn-row"><button class="btn btn-gold" type="submit">Submit for approval</button></div></form>';
    } else if (me.status === 'pending') {
      html += '<p class="notice">Submitted ' + esc(day(me.profile_submitted_at)) + '. Puppy Connection will email you when it is approved.</p>' +
        // Workplan A13. A breeder who submitted before references were asked for adds one here.
        '<form id="reference" class="card" novalidate><h2>' + (me.reference ? 'Your reference' : 'Add a reference') + '</h2>' + referenceFieldsHtml(me) +
        '<div class="btn-row"><button class="btn btn-primary" type="submit">Save reference</button></div></form>';
    }
    shell(html, true);
    loadBreeds().then(function () { extras(editable); });
    guaranteeCard(editable);
    var pf = $('#profile');
    if (editable) pf.addEventListener('submit', function (e) {
      e.preventDefault();
      api('PUT', '/api/profile', formData(pf)).then(function (me2) { state.me = me2; toast('Profile saved'); profile(); }).catch(function (err) { showError(pf, err); });
    });
    var sf = $('#submit');
    if (sf) sf.addEventListener('submit', function (e) {
      e.preventDefault();
      var d = formData(sf);
      if (!d.accept_terms) return showError(sf, new Error('Tick the box to accept the listing terms.'));
      if (!me.seller_confirmed_at && !d.confirm_seller) return showError(sf, new Error('Tick the box to confirm you are the seller of the puppies you list.'));
      api('POST', '/api/profile/submit', { accept_terms: true, confirm_seller: true, reference: referenceBody(d) }).then(function (me2) { state.me = me2; toast('Submitted for approval'); location.hash = '#/'; })
        .catch(function (err) { showError(sf, err); });
    });
    var rf = $('#reference');
    if (rf) rf.addEventListener('submit', function (e) {
      e.preventDefault();
      api('POST', '/api/profile/reference', referenceBody(formData(rf))).then(function (me2) { state.me = me2; toast('Reference saved'); profile(); })
        .catch(function (err) { showError(rf, err); });
    });
  }

  /* Plan P2.3. The optional extras on the breeder page: a logo, one kennel photo, the breeds
     they raise and a Facebook page. Images go through the same in-browser shrink as puppy
     photos and upload as soon as they are chosen. */
  function extras(editable) {
    var slot = $('#extras-slot');
    if (!slot) return;
    var x = state.me.extras || { breeds: [] };
    var dis = editable ? '' : ' disabled';
    var mine = {}; x.breeds.forEach(function (b) { mine[b.id] = true; });
    function pic(kind, label, url, hint) {
      return '<div class="brand-slot" data-kind="' + kind + '"><b>' + esc(label) + '</b>' +
        (url ? '<img src="' + esc(url) + '&size=card" alt="' + esc(label) + '">' : '<div class="brand-empty">None yet</div>') +
        '<div class="hint">' + esc(hint) + '</div>' +
        (editable ? '<div class="btn-row"><label class="btn btn-sm" for="in-' + kind + '">' + (url ? 'Replace' : 'Upload') + '</label>' +
          '<input id="in-' + kind + '" type="file" accept="image/*" hidden>' + (url ? '<button type="button" class="btn btn-sm btn-quiet" data-unbrand="' + kind + '">Remove</button>' : '') + '</div>' : '') +
        '<p class="error" hidden></p></div>';
    }
    slot.innerHTML = '<section class="card" id="extras"><h2>Extras for your page</h2><p class="muted small">All optional.</p>' +
      '<div class="brand-grid">' + pic('logo', 'Logo', x.logo_url, 'Shown on your breeder page.') + pic('kennel', 'Kennel photo', x.kennel_url, 'One photo of your home, kennel or family with the dogs.') + '</div>' +
      '<form id="extras-form" novalidate><fieldset class="breed-picks"><legend>Breeds you raise</legend>' + state.breeds.map(function (b) {
        return '<label class="check"><input type="checkbox" name="breed" value="' + esc(b.id) + '"' + (mine[b.id] ? ' checked' : '') + dis + '> ' + esc(b.name) + '</label>';
      }).join('') + '</fieldset>' +
      '<div class="field"><label for="f-facebook">Facebook page</label><input id="f-facebook" name="facebook_url" type="url" value="' + esc(x.facebook_url || '') + '" placeholder="https://www.facebook.com/yourkennel"' + dis + '>' +
      '<div class="hint">Optional. The address of your kennel\'s Facebook page.</div></div>' +
      (editable ? '<button class="btn btn-primary" type="submit">Save extras</button>' : '') + '</form></section>';
    // Alex, 2026-10-31. A find box over the breeds, with the ticked ones first and always shown.
    if (window.PCPicker) window.PCPicker.checks($('#extras-form .breed-picks'), { label: 'Find a breed', none: 'No other breed matches that' });
    if (!editable) return;
    var form = $('#extras-form');
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var ids = $$('input[name=breed]:checked', form).map(function (c) { return c.value; });
      api('PUT', '/api/profile/extras', { facebook_url: $('#f-facebook').value, breed_ids: ids })
        .then(function (me2) { state.me = me2; toast('Extras saved'); profile(); }).catch(function (err) { showError(form, err); });
    });
    $$('.brand-slot', slot).forEach(function (box) {
      var kind = box.dataset.kind, input = $('input[type=file]', box), err = $('.error', box);
      function done(msg) { return api('GET', '/api/me').then(function (me2) { state.me = me2; toast(msg); profile(); }); }
      if (input) input.addEventListener('change', function () {
        var file = input.files && input.files[0];
        if (!file) return;
        err.hidden = true;
        var fb = fileBusy(input, 'Uploading…');
        shrink(file).then(function (s) {
          return api('POST', '/api/profile/' + kind, undefined, s.full).then(function () {
            if (s.card) return api('POST', '/api/profile/' + kind + '/card', undefined, s.card).catch(function () {});
          });
        }).then(function () { return done(kind === 'logo' ? 'Logo saved' : 'Kennel photo saved'); })
          .catch(function (e2) { err.hidden = false; err.textContent = e2.message; })
          .then(fb.done);
      });
      var rm = $('[data-unbrand]', box);
      if (rm) rm.addEventListener('click', function () {
        if (!pcConfirm(rm, kind === 'logo' ? 'Remove your logo?' : 'Remove your kennel photo?', { yes: 'Remove', danger: true })) return;
        api('DELETE', '/api/profile/' + kind).then(function () { return done(kind === 'logo' ? 'Logo removed' : 'Kennel photo removed'); })
          .catch(function (e2) { err.hidden = false; err.textContent = e2.message; });
      });
    });
  }

  /* migrations/0105 (Alex, 2026-11-27). The kennel's one health guarantee, the breeder's own document,
     which covers every puppy. Families sign it from a link the breeder sends from a puppy. */
  function guaranteeCard(editable) {
    var slot = $('#guarantee-slot');
    if (!slot) return;
    var g = state.me.extras && state.me.extras.guarantee;
    var pub = !!(g && g.visibility === 'public');
    slot.innerHTML = '<section class="card" id="guarantee"><h2>Your health guarantee</h2>' +
      '<p class="muted small">Upload your own health guarantee once, as a PDF or a photo of the page. It covers every puppy you list. When a family agrees to buy a puppy, open that puppy and send them a link to sign it.</p>' +
      (g ? '<p><a href="' + esc(g.file) + '" target="_blank" rel="noopener">' + esc(g.title) + '</a> <span class="muted small">' + (g.pdf ? 'PDF' : 'image') + ', updated ' + esc(day(g.updated_at)) + '</span></p>'
        : '<p class="muted small">No guarantee yet.</p>') +
      (editable
        ? '<fieldset class="field doc-vis"><legend>Who can read it before they buy</legend>' +
          '<label class="check"><input type="radio" name="g-vis" value="public"' + (pub ? ' checked' : '') + '><span>Families, on your breeder page and puppy pages</span></label>' +
          '<label class="check"><input type="radio" name="g-vis" value="private"' + (pub ? '' : ' checked') + '><span>Only the families you send it to, and Puppy Connection staff</span></label></fieldset>' +
          '<div class="btn-row"><label class="btn btn-sm" for="g-file">' + (g ? 'Replace' : 'Upload') + '</label><input id="g-file" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" hidden>' +
          (g ? '<button type="button" class="btn btn-sm btn-quiet" id="g-remove">Remove</button>' : '') + '</div>' +
          '<div class="hint">Up to 10 MB. Replacing it later never changes a guarantee a family has already been sent or signed.</div>'
        : (g ? '<span class="pill' + (pub ? ' pill-ok' : '') + '">' + (pub ? 'Families can read it' : 'Private') + '</span>' : '')) +
      '<p class="error" hidden></p></section>';
    if (!editable) return;
    var err = $('#guarantee .error');
    function fail(e2) { err.hidden = false; err.textContent = e2.message; }
    function done(msg) { return refreshMe().then(function () { toast(msg); guaranteeCard(editable); }); }
    function vis() { var c = $('input[name=g-vis]:checked', slot); return c ? c.value : 'private'; }
    var input = $('#g-file');
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      if (!file) return;
      err.hidden = true;
      var fb = fileBusy(input, 'Uploading…');
      api('POST', '/api/profile/guarantee?visibility=' + vis(), undefined, file)
        .then(function () { return done(g ? 'Guarantee replaced' : 'Guarantee saved'); })
        .catch(fail).then(fb.done);
    });
    if (g) $$('input[name=g-vis]', slot).forEach(function (r) {
      r.addEventListener('change', function () {
        err.hidden = true;
        api('PUT', '/api/profile/guarantee', { visibility: vis() })
          .then(function () { return done(vis() === 'public' ? 'Families can read your guarantee on the site' : 'Your guarantee is private'); })
          .catch(fail);
      });
    });
    var rm = $('#g-remove');
    if (rm) rm.addEventListener('click', function () {
      if (!pcConfirm(rm, 'Remove your health guarantee? Guarantees already sent or signed keep their copies.', { yes: 'Remove', danger: true })) return;
      api('DELETE', '/api/profile/guarantee').then(function () { return done('Guarantee removed'); }).catch(fail);
    });
  }

  /* migrations/0105. On a puppy: send the family buying it a link to sign the kennel's guarantee, and
     see where each link stands. The link is shown once, when it is made. */
  var SIGN_WORDS = { signed: 'Signed', waiting: 'Waiting to be signed', expired: 'Link ran out' };
  function signingSection(x, canEdit) {
    var g = state.listings && state.listings.guarantee;
    var list = x.signings || [];
    // Alex, 2026-12-06, from the approved editor. Its own panel, under the documents.
    var close = function (body) { return pn('Health guarantee', body, list.length ? pnCount(list.length) : '', 'signing'); };
    var out = '';
    if (!g && !list.length) {
      return close('<p class="hint" style="margin:0">Upload your health guarantee on <a href="#/profile">your profile</a>, and you can send the family buying ' + esc(x.name) + ' a link to sign it here.</p>');
    }
    out += '<p class="hint" style="margin:0">Send the family buying ' + esc(x.name) + ' your guarantee to sign. You and the family each get an emailed copy once they sign.</p>';
    if (list.length) out += '<ul class="sg-list" style="list-style:none;margin:.5rem 0;padding:0">' + list.map(function (s) {
      return '<li style="padding:.5rem 0;border-top:1px solid var(--line, #e2ddd1)" data-sg="' + esc(s.id) + '"><b>' + esc(s.family_name) + '</b> ' +
        '<span class="pill' + (s.status === 'signed' ? ' pill-ok' : '') + '">' + SIGN_WORDS[s.status] + '</span>' +
        '<div class="small muted">' + (s.status === 'signed'
          ? 'Signed by ' + esc(s.signed_name) + ' on ' + esc(day(s.signed_at)) + '. Sent to ' + esc(s.family_email) + '.'
          : 'Sent to ' + esc(s.family_email) + ' on ' + esc(day(s.sent_at)) + (s.status === 'waiting' ? ', and the link works until ' + esc(day(s.expires_at)) + '.' : '.')) + '</div>' +
        '<div class="btn-row" style="margin-top:.3rem">' +
          (s.copy ? '<a class="btn btn-sm" href="' + esc(s.copy) + '" target="_blank" rel="noopener">Signed copy</a>' : '') +
          (canEdit && s.status === 'waiting' ? '<button type="button" class="btn btn-sm btn-quiet" data-sg-cancel="' + esc(s.id) + '">Cancel link</button>' : '') +
        '</div></li>';
    }).join('') + '</ul>';
    if (g && canEdit) out += '<form class="sg-form" novalidate><div class="grid-2">' +
      '<div class="field"><label for="sg-family">Family\'s name</label><input id="sg-family" name="family_name" type="text" maxlength="120" autocomplete="off"></div>' +
      '<div class="field"><label for="sg-email">Family\'s email</label><input id="sg-email" name="family_email" type="email" maxlength="254" autocomplete="off"></div></div>' +
      '<div class="btn-row"><button class="btn btn-primary btn-sm" type="submit">Send signing link</button></div>' +
      '<div class="hint">Puppy Connection emails them the link, and it works for ' + esc((state.listings && state.listings.sign_days) || 30) + ' days.</div>' +
      '<p class="error" hidden></p><div class="sg-sent" hidden></div></form>';
    return close(out);
  }
  function wireSigning(d, x, canEdit) {
    if (!canEdit) return;
    function reopen() { return loadListings().then(function () { puppyDrawer(findPuppy(x.id)); }); }
    $$('[data-sg-cancel]', d).forEach(function (b) {
      b.addEventListener('click', function () {
        if (!pcConfirm(b, 'Cancel this signing link? The family will no longer be able to sign with it.', { yes: 'Cancel link', danger: true })) return;
        api('POST', '/api/guarantee-signings/' + b.dataset.sgCancel + '/cancel', {}).then(function () { toast('Link canceled'); return reopen(); })
          .catch(function (e2) { toast(e2.message); });
      });
    });
    var form = $('.sg-form', d);
    if (!form) return;
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var err = $('.error', form), sent = $('.sg-sent', form);
      err.hidden = true;
      api('POST', '/api/puppies/' + x.id + '/guarantee-signings', formData(form)).then(function (r) {
        return loadListings().then(function () {
          puppyDrawer(findPuppy(x.id));
          var f2 = $('#drawer .sg-form') || $('.sg-form');
          var box = f2 ? $('.sg-sent', f2) : null;
          if (!box) return;
          box.hidden = false;
          box.innerHTML = '<p class="notice small" style="margin-top:.6rem">' + (r.emailed ? 'Sent. ' + esc(r.signing.family_email) + ' has an email with the link.' : 'The link is ready, but the email could not be sent. Copy the link and send it yourself.') +
            ' You can also copy the link to text it. It is shown only now.</p><div class="field"><input type="text" readonly value="' + esc(r.link) + '" aria-label="Signing link"></div>' +
            '<button type="button" class="btn btn-sm" data-sg-copy>Copy link</button>';
          var copy = $('[data-sg-copy]', box);
          copy.addEventListener('click', function () {
            var field = $('input', box);
            field.select();
            (navigator.clipboard ? navigator.clipboard.writeText(r.link) : Promise.reject()).then(function () { toast('Link copied'); }, function () { document.execCommand('copy'); toast('Link copied'); });
          });
        });
      }).catch(function (e2) { err.hidden = false; err.textContent = e2.message; });
    });
  }

  // ------------------------------------------------------------ add a kennel
  /* Alex, 2026-11-09. The main contact of an approved kennel adds another with its whole profile.
     It is created waiting for approval with them as main contact, the portal moves to it, and the
     logo and kennel photo upload to it next. Puppy Connection is emailed to review it. */
  function addKennelScreen() {
    var me = state.me;
    if (!me.can_add_kennel) { location.replace('#/'); return; }
    function f(name, label, type, hint, attrs) {
      return '<div class="field"><label for="k-' + name + '">' + esc(label) + '</label><input id="k-' + name + '" name="' + name + '" type="' + (type || 'text') + '"' + (attrs || '') + '>' + (hint ? '<div class="hint">' + esc(hint) + '</div>' : '') + '</div>';
    }
    function pic(kind, label, hint) {
      return '<div class="brand-slot" data-kind="' + kind + '"><b>' + esc(label) + '</b><div class="hint">' + esc(hint) + '</div>' +
        '<input id="k-in-' + kind + '" type="file" accept="image/*" aria-label="' + esc(label) + '"></div>';
    }
    loadBreeds().then(function () {
      shell(head('Add a kennel', 'Fill in the new kennel\'s profile as buyers will see it. You become its main contact, and Puppy Connection approves it before it or its puppies show on the site.') +
        '<form id="add-kennel-form" class="card" novalidate>' +
        f('business_name', 'Business name', 'text', null, ' required') +
        '<div class="grid-2">' + f('public_phone', 'Phone buyers can call', 'tel') + f('public_email', 'Email buyers can write to', 'email') + '</div>' +
        '<div class="grid-2">' + f('city', 'Town or city') + f('state', 'State') + '</div>' +
        '<p class="hint" style="margin-top:-.4rem">Town and state only. The street address is never shown.</p>' +
        f('website_url', 'Website', 'url', 'Optional. Starts with https://') +
        f('contact_name', 'Contact name', 'text', 'Private, for Puppy Connection only.') +
        '<div class="field"><label for="k-description">About the kennel</label><textarea id="k-description" name="description"></textarea><div class="hint">A few short paragraphs. Leave a blank line between them.</div></div>' +
        '<div class="brand-grid">' + pic('logo', 'Logo', 'Optional. Shown on the breeder page.') + pic('kennel', 'Kennel photo', 'Optional. One photo of the home, kennel or family with the dogs.') + '</div>' +
        '<fieldset class="breed-picks"><legend>Breeds they raise</legend>' + state.breeds.map(function (b) {
          return '<label class="check"><input type="checkbox" name="breed" value="' + esc(b.id) + '"> ' + esc(b.name) + '</label>';
        }).join('') + '</fieldset>' +
        f('facebook_url', 'Facebook page', 'url', 'Optional. The address of the kennel\'s Facebook page.', ' placeholder="https://www.facebook.com/yourkennel"') +
        '<div class="terms-preview">' + termsParas(me.terms ? me.terms.body : '') + '</div>' +
        '<label class="check" for="k-accept-terms"><input type="checkbox" id="k-accept-terms" name="accept_terms"> I have read and accept the <a href="/terms" target="_blank" rel="noopener">listing terms</a> for this kennel.</label>' +
        '<label class="check" for="k-confirm-seller"><input type="checkbox" id="k-confirm-seller" name="confirm_seller"> I am the seller of every puppy this kennel lists. Puppy Connection does not sell puppies, and each sale is agreed between the kennel and the buyer.</label>' +
        '<div class="btn-row"><button class="btn btn-gold" type="submit">Add the kennel and submit for approval</button><a class="btn btn-quiet" href="#/">Cancel</a></div></form>', true);
      if (window.PCPicker) window.PCPicker.checks($('#add-kennel-form .breed-picks'), { label: 'Find a breed', none: 'No other breed matches that' });
      var form = $('#add-kennel-form');
      var allowDuplicate = false;
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var d = formData(form);
        if (!d.accept_terms) return showError(form, new Error('Tick the box to accept the listing terms.'));
        if (!d.confirm_seller) return showError(form, new Error('Tick the box to confirm the kennel is the seller of the puppies it lists.'));
        var body = { business_name: d.business_name, public_phone: d.public_phone, public_email: d.public_email, city: d.city, state: d.state,
          website_url: d.website_url, contact_name: d.contact_name, description: d.description, facebook_url: d.facebook_url,
          breed_ids: $$('input[name=breed]:checked', form).map(function (c) { return c.value; }),
          accept_terms: true, confirm_seller: true, allow_duplicate: allowDuplicate };
        var btn = $('button[type=submit]', form);
        btn.disabled = true;
        api('POST', '/api/kennels', body).then(function () {
          // The session is on the new kennel now, so the pictures upload to it.
          var ups = ['logo', 'kennel'].map(function (kind) {
            var input = $('#k-in-' + kind), file = input.files && input.files[0];
            if (!file) return Promise.resolve(true);
            return shrink(file).then(function (s) {
              return api('POST', '/api/profile/' + kind, undefined, s.full).then(function () {
                if (s.card) return api('POST', '/api/profile/' + kind + '/card', undefined, s.card).catch(function () {});
              });
            }).then(function () { return true; }, function () { return false; });
          });
          return Promise.all(ups).then(function (ok) {
            toast(ok.every(Boolean) ? 'Kennel added and submitted for approval' : 'Kennel added. A picture did not upload, so add it under Profile.');
            location.hash = '#/';
          });
        }).catch(function (err) {
          btn.disabled = false;
          if (err.status === 409 && err.data && err.data.duplicate && window.pcAsk) {
            return window.pcAsk(err.message, { yes: 'Add it anyway' }).then(function (yes) { if (yes) { allowDuplicate = true; form.requestSubmit(); } });
          }
          showError(form, err);
        });
      });
    });
  }

  // ------------------------------------------------------------ litters and puppies
  function loadListings() {
    return api('GET', '/api/listings').then(function (L) { state.listings = L; return L; });
  }
  function loadBreeds() {
    if (state.breeds.length) return Promise.resolve(state.breeds);
    return api('GET', '/api/breeds').then(function (b) { state.breeds = b; return b; });
  }
  // Alex, 2026-10-31. Every breed select takes a typed search (combo.js), since the list grows to
  // about 330. The select stays the form's control, and without combo.js it works as before.
  function breedSearch(sel) { if (sel && window.PCPicker) window.PCPicker.select(sel, { none: 'No breed matches that' }); }

  // End dates and renewals exist only when listings expire (listing_days above 0, plan D8).
  function expiring() { return !!(state.listings && state.listings.listing_days > 0); }

  function puppyChips(x) {
    var chips = [];
    if (x.publication_state === 'archived') chips.push('<span class="pill">Removed</span>');
    else if (x.is_public) chips.push('<span class="pill pill-ok">' + (expiring() && x.expires_at ? 'Listed until ' + esc(day(x.expires_at)) : 'Listed') + '</span>');
    else if (x.inactive_stage === 'offline') chips.push('<span class="pill pill-warn">Offline, needs a photo</span>');
    else if (x.inactive_stage === 'removed') chips.push('<span class="pill pill-warn">Removed, can relist</span>');
    else if (x.publication_state === 'expired') chips.push('<span class="pill pill-warn">Listing ended</span>');
    else if (x.publication_state === 'published') chips.push('<span class="pill pill-warn">Paid, not showing</span>');
    else if (!x.pay_block) chips.push('<span class="pill pill-gold">Not listed yet</span>');
    else chips.push('<span class="pill">Draft</span>');
    if (x.operator_hold) chips.push('<span class="pill pill-alert">' + (x.hold_kind === 'photos' ? 'Offline until new photos' : 'Paused by Puppy Connection') + '</span>');
    if (x.held_by) chips.push('<span class="pill pill-gold">In checkout</span>');
    if (x.availability !== 'available') chips.push('<span class="pill">' + (x.availability === 'placed' ? 'Placed' : 'Pending') + '</span>');
    return chips.join('');
  }

  /* Plan P2.1. Where a puppy stands, in one sentence a breeder can act on. A draft names
     exactly what it still needs before it can be paid for, from the server's own check. */
  function standing(x) {
    var L = state.listings || {};
    var fee = L.list_free ? 'free' : money(L.fee_cents);
    if (x.publication_state === 'archived') return { tone: '', text: 'Removed from your listings.' };
    if (x.operator_hold && x.hold_kind === 'photos') return { tone: 'alert', text: 'Taken off the site by Puppy Connection until new photos are uploaded.' + (x.hold_reason ? ' ' + x.hold_reason : '') + ' Upload a photo that meets the photo standard and it comes back on its own.', photos: true };
    if (x.operator_hold) return { tone: 'alert', text: 'Paused by Puppy Connection, so it is off the site for now. Contact Puppy Connection to restore it.' };
    if (x.held_by) return { tone: 'gold', text: 'In checkout. A payment has started and not finished. If it is not finished, the puppy is free to pay for again within the hour.' };
    var place = x.availability === 'placed' ? ' Buyers see it marked placed.' : x.availability === 'pending' ? ' Buyers see it marked pending.' : '';
    if (x.is_public && x.schedule && x.schedule.stage === 'warned') {
      return { tone: 'gold', text: 'Listed, and it needs a new photo. Add one' + (x.schedule.by ? ' by ' + day(x.schedule.by) : '') + ' to keep it on the site.' + place, photos: true };
    }
    if (x.is_public) {
      var until = expiring() && x.expires_at ? ' until ' + day(x.expires_at) : '';
      var renew = expiring() && !x.pay_block ? ' Renewal is open now.' : '';
      return { tone: 'ok', text: 'Listed on the site' + until + '.' + place + renew, renew: expiring() && !x.pay_block, plain: !until && !place && !renew };
    }
    if (x.inactive_stage === 'offline') {
      return { tone: 'warn', text: 'Off the site because it had no new photo for six weeks. Add a new photo by ' + day(x.schedule && x.schedule.by) + ' and it comes straight back, free.', photos: true };
    }
    if (x.inactive_stage === 'removed') {
      return { tone: 'warn', text: 'Removed from the site after twelve weeks with no new photo. Everything is kept, so you can relist it for ' + fee + ' without entering it again.' +
        (x.pay_block ? ' Before it can be relisted, it needs ' + ((x.needs && x.needs.length) ? x.needs.join(' and ') : 'attention') + '.' : ''), relist: !x.pay_block, photos: !!x.pay_block };
    }
    if (x.publication_state === 'expired') return { tone: 'warn', text: 'The listing ended' + (x.expires_at ? ' on ' + day(x.expires_at) : '') + '. Renew it for ' + fee + ' to put it back on the site.', renew: !x.pay_block };
    if (x.publication_state === 'published') return { tone: 'warn', text: 'Paid for, but not showing on the site right now, because your account is paused.' };
    if (!x.pay_block) return { tone: 'gold', text: (planRoom(1) ? 'Ready to list' + noFee() + '.' : 'Ready to list for ' + fee + '.') + place, pay: true };
    var needs = (x.needs && x.needs.length) ? 'Before it can be paid for, it needs ' + x.needs.join(' and ') + '.' : x.pay_block;
    return { tone: '', text: needs };
  }
  /* Alex, 2026-10-31. Littermates share a mom, a dad and a birth date. A puppy in the wrong litter moves to
     another litter of the same breed, or to a new one of its own, keeping its photos and documents. */
  function moveBox(x) {
    var here = findLitter(x.litter_id);
    if (!here) return '';
    var others = (state.listings.litters || []).filter(function (l) { return !l.archived_at && l.id !== here.id && l.breed_id === here.breed_id; });
    return '<details class="move-litter"><summary>Not in the right litter?</summary>' +
      '<form id="move-litter" class="dsec-line" novalidate><div class="field" style="margin:0"><label for="move-to">Move ' + esc(x.name) + ' to</label><select id="move-to"><option value="">Choose a litter</option>' +
      others.map(function (l) { return '<option value="' + esc(l.id) + '">' + esc(litterLabel(l)) + '</option>'; }).join('') +
      '<option value="new">A new litter of its own (same breed and dates)</option></select></div>' +
      '<button class="btn btn-sm btn-act" type="submit">Move</button></form>' +
      '<p class="hint">Littermates share a mom, a dad and a birth date. Photos and documents move with the puppy.</p></details>';
  }
  function pupCount(l) { return (l.puppies || []).filter(function (p) { return p.publication_state !== 'archived'; }).length; }
  /* One litter in a list, by its birth date, parents and puppies, with the breed first where it varies. */
  function litterLabel(l, breed) {
    var mom = l.mom_id ? parentName(l.mom_id) : '', dad = l.dad_id ? parentName(l.dad_id) : '';
    var born = l.born_on ? 'Born ' + day(l.born_on) : 'No birth date';
    return (breed ? l.breed_name + ', ' + born.charAt(0).toLowerCase() + born.slice(1) : born) +
      (mom || dad ? ', ' + [mom, dad].filter(Boolean).join(' and ') : ', no parents picked') + ', ' + plural(pupCount(l), 'puppy', 'puppies');
  }
  /* Alex, 2026-10-31. The next step for a saved puppy that can be listed, at the foot of its form. */
  function payNext(x) {
    var s = standing(x), fee = money((state.listings && state.listings.fee_cents) || 0);
    if (!s.pay && !s.renew) return '';
    return '<div class="pay-next"><p><b>' + esc(x.name) + (s.renew ? ' can be renewed.' : ' is ready to list.') + '</b> ' +
      (s.renew ? 'Renew to keep the listing on the site.' : 'Pay now, or add the rest of the litter first and pay for them together.') + '</p>' +
      '<a class="btn btn-gold" data-pay-next href="#/pay?p=' + esc(x.id) + '">' + (s.renew ? 'Renew ' : planRoom(1) ? 'List ' : 'Pay to list ') + esc(x.name) + (planRoom(1) ? noFee() : fee ? ', ' + esc(fee) : '') + '</a></div>';
  }
  function standingLine(x) {
    var s = standing(x);
    // The Listed pill already says it all for a plain listing, so the line is left out.
    if (s.plain) return '';
    // Amber, 2026-12-09. A draft that is ready is not on the site, so the card says so and pays from here.
    if (s.pay) {
      var fee = money((state.listings || {}).fee_cents);
      var canPay = state.me && state.me.status === 'approved';
      return '<div class="standing-pay"><p><b>Not on the site yet.</b> Families cannot see ' + esc(x.name) + ' until it is listed.</p>' +
        (canPay ? '<button type="button" class="btn btn-sm btn-gold" data-checkout="' + esc(x.id) + '">' + (planRoom(1) ? 'List' + noFee() : 'Pay ' + esc(fee) + ' to list') + '</button>'
          : '<a class="btn btn-sm btn-gold" href="#/pay?p=' + esc(x.id) + '">Pay to list</a>') + '</div>';
    }
    return '<div class="standing' + (s.tone ? ' standing-' + s.tone : '') + '">' + esc(s.text) +
      (s.pay ? ' <a href="#/pay">' + ((state.listings || {}).list_free ? 'List it' : 'Pay to list') + '</a>' : s.renew ? ' <a href="#/pay">Renew</a>' : '') +
      (s.photos ? ' <button type="button" class="btn btn-sm btn-gold" data-photos="' + esc(x.id) + '">Add a photo</button>' : '') +
      (s.relist ? ' <button type="button" class="btn btn-sm btn-primary" data-relist="' + esc(x.id) + '">Relist' + ((state.listings || {}).list_free ? ' free' : ' for ' + esc(money((state.listings || {}).fee_cents))) + '</button>' : '') + '</div>';
  }

  function litters() {
    var me = state.me;
    var canEdit = drafting(me);
    Promise.all([loadListings(), loadBreeds()]).then(function (res) {
      var L = res[0];
      var active = L.litters.filter(function (l) { return !l.archived_at; });
      var html = head('Litters and puppies', 'Each litter holds its puppies. Add photos to a puppy, then pay to list it.', canEdit ? '<button class="btn btn-primary" data-new-puppy>Add a puppy</button><button class="btn" id="add-litter">Add a litter</button>' : '');
      if (!canEdit) html += '<p class="notice">' + (me.status === 'suspended' ? 'Your account is paused, so this is read only.' : 'Litters open once your account is approved.') + '</p>';
      // Alex, 2026-12-23, from Hope and Mary. A puppy makes its litter as it is added, and the mom and dad can be added there too.
      if (!active.length) html += '<div class="card">' + empty('No litters yet', canEdit ? 'Add a puppy and its litter together. You can add the mom and dad there too, now or later.' : '',
        canEdit ? '<div class="btn-row" style="justify-content:center"><button class="btn btn-primary" data-new-puppy>Add a puppy</button><button class="btn" data-first-litter>Add a litter</button></div>' : '') + '</div>';
      // Alex, 2026-10-31. Find a puppy by name, breed, color or sex, and narrow by status, for kennels with many puppies.
      var total = active.reduce(function (n, l) { return n + l.puppies.filter(function (x) { return x.publication_state !== 'archived'; }).length; }, 0);
      if (total > 1) html += '<div class="pup-search"><label class="sr" for="pup-q">Find a puppy</label><input id="pup-q" type="search" placeholder="Find a puppy by name, breed, color or sex" autocomplete="off">' +
        '<label class="sr" for="pup-st">Show</label><select id="pup-st"><option value="">All puppies</option><option value="available">Available</option><option value="pending">Pending</option><option value="placed">Placed</option>' +
        '<option value="listed">On the site</option><option value="unlisted">Not on the site</option></select><span class="muted small" id="pup-count" aria-live="polite"></span></div>';
      active.forEach(function (l) {
        var pups = l.puppies.filter(function (x) { return x.publication_state !== 'archived'; });
        html += '<section class="card" data-litter-card aria-label="' + esc(l.breed_name) + ' litter"><div class="card-head"><div><h2>' + esc(l.breed_name) + '</h2>' +
          '<div class="muted small">' + (l.born_on ? 'Born ' + esc(day(l.born_on)) : 'Birth date not set') + (l.ready_on ? ', ready ' + esc(day(l.ready_on)) : '') +
          (l.mom_weight_lb || l.dad_weight_lb ? '. Parents ' + (l.mom_weight_lb ? esc(l.mom_weight_lb) + ' lb mom' : '') + (l.mom_weight_lb && l.dad_weight_lb ? ', ' : '') + (l.dad_weight_lb ? esc(l.dad_weight_lb) + ' lb dad' : '') : '') +
          // Workplan A19. The saved mom and dad, by name.
          (l.mom_id || l.dad_id ? '. ' + [l.mom_id ? 'Mom ' + esc(parentName(l.mom_id)) : '', l.dad_id ? 'Dad ' + esc(parentName(l.dad_id)) : ''].filter(Boolean).join(', ') : '') + '</div></div>' +
          (canEdit ? '<div class="btn-row" style="margin:0"><button class="btn btn-sm btn-danger" data-remove-litter="' + esc(l.id) + '">Remove litter</button><button class="btn btn-sm" data-edit-litter="' + esc(l.id) + '">Edit litter</button><button class="btn btn-sm" data-add-many="' + esc(l.id) + '">Add several</button><button class="btn btn-sm btn-primary" data-add-puppy="' + esc(l.id) + '">Add a puppy</button></div>' : '') + '</div>' +
          (function () {
            var due = pups.filter(function (x) { return standing(x).pay; });
            if (due.length < 2 || me.status !== 'approved') return '';
            return '<div class="litter-pay"><p><b>' + due.length + ' puppies in this litter are not on the site yet.</b> ' + (planRoom(due.length) ? 'List them together' + noFee() + '.' : 'List them together in one payment.') + '</p>' +
              '<button type="button" class="btn btn-gold" data-checkout="' + esc(due.map(function (x) { return x.id; }).join(',')) + '">' + esc(listWords(due.length)) + '</button></div>';
          })() +
          (pups.length ? '<div class="puppy-grid">' + pups.map(function (x) {
            var img = x.photos[0] ? '<img class="thumb" src="' + esc(cardUrl(x.photos[0].url)) + '" alt="">' : '<div class="thumb-empty">No photo</div>';
            var live = x.availability === 'placed' ? ['available', 'Mark available'] : ['placed', 'Mark placed'];
            var canAvail = canEdit && (x.is_public || x.availability !== 'available');
            var editBtn = '<button class="btn btn-sm" data-edit-puppy="' + esc(x.id) + '">' + (canEdit ? 'Edit' : 'View') + '</button>';
            var availBtn = canAvail ? '<button class="btn btn-sm btn-quiet" data-avail="' + esc(x.id) + '" data-to="' + live[0] + '">' + live[1] + '</button>' : '';
            var price = x.price_cents == null ? 'No price yet' : esc(money(x.price_cents));
            var facts = [x.sex ? esc(x.sex) : '', x.color ? esc(x.color) : ''].filter(Boolean).join(', ');
            // Alex, 2026-12-06. Views and clicks stay on the Views and clicks page, not on each card.
            var counts = plural(x.photos.length, 'photo');
            var p0 = x.photos[0];
            return '<div class="puppy-card" data-q="' + esc([x.name, l.breed_name, x.color, x.sex].filter(Boolean).join(' ').toLowerCase()) + '" data-st="' + esc(x.availability + ' ' + (x.is_public ? 'listed' : 'unlisted')) + '"><div class="pc-top">' + img + '<div class="meta"><b>' + esc(x.name) + '</b><span class="muted small">' + price +
              (facts ? ', ' + facts : '') + '. ' + counts + '</span>' +
              '<div class="chips">' + puppyChips(x) + '</div></div>' + editBtn + '</div>' +
              // Alex, 2026-11-12. The phone row: name and price, the states, then Edit and Mark placed beside the photo.
              mrow({ photo: p0 ? { src: cardUrl(p0.url), w: p0.w, h: p0.h, fx: p0.focus_x, fy: p0.focus_y } : null, name: esc(x.name), side: '<span class="mrow-price">' + price + '</span>',
                sub: '<span class="chips">' + puppyChips(x) + '</span>', acts: editBtn + availBtn.replace(' btn-quiet', '') }) +
              '<p class="mrow-more">' + (facts ? facts + '. ' : '') + counts + '</p>' + standingLine(x) +
              '<div class="row-actions">' +
              (canAvail ? availBtn.replace('class="btn ', 'class="pc-desk btn ') : '') +
              (canEdit ? '<button class="btn btn-sm btn-quiet" data-dup="' + esc(x.id) + '">Duplicate</button>' : '') +
              (x.site_url ? '<a class="btn btn-sm btn-quiet" href="' + esc(x.site_url) + '" target="_blank" rel="noopener">View on site</a>' : '') +
              // Alex, 2026-11-01. Remove from the card, without opening the puppy.
              (canEdit ? '<button class="btn btn-sm btn-quiet btn-danger rm-pup" data-remove-puppy="' + esc(x.id) + '">Remove</button>' : '') + '</div></div>';
          }).join('') + '</div>' : '<p class="muted small">No puppies in this litter yet.</p>') +
          // Alex, 2026-11-11. On a phone Remove litter leaves the buttons used daily and sits at the end of the litter.
          (canEdit ? '<div class="litter-foot"><button class="btn btn-quiet btn-danger" data-remove-litter="' + esc(l.id) + '">Remove litter</button></div>' : '') + '</section>';
      });
      shell(html);
      var pq = $('#pup-q'), pst = $('#pup-st');
      function findPups() {
        var words = String(pq.value || '').toLowerCase().split(/\s+/).filter(Boolean), st = pst.value, shown = 0, on = words.length || st;
        state.pupFilter = { q: pq.value, st: st };
        $$('[data-litter-card]').forEach(function (sec) {
          var any = false;
          $$('.puppy-card', sec).forEach(function (c) {
            var ok = words.every(function (w) { return c.dataset.q.indexOf(w) >= 0; }) && (!st || (' ' + c.dataset.st + ' ').indexOf(' ' + st + ' ') >= 0);
            c.hidden = !ok; if (ok) { any = true; shown += 1; }
          });
          sec.hidden = on && !any;
        });
        $('#pup-count').textContent = on ? (shown ? plural(shown, 'puppy', 'puppies') + ' found' : 'No puppy matches') : '';
      }
      if (pq) {
        if (state.pupFilter) { pq.value = state.pupFilter.q || ''; pst.value = state.pupFilter.st || ''; findPups(); }
        pq.addEventListener('input', findPups); pst.addEventListener('change', findPups);
      }
      $$('#add-litter, [data-first-litter]').forEach(function (b) { b.addEventListener('click', function () { litterDrawer(null); }); });
      $$('[data-new-puppy]').forEach(function (b) { b.addEventListener('click', function () { puppyDrawer(null); }); });
      $$('[data-edit-litter]').forEach(function (b) { b.addEventListener('click', function () { litterDrawer(findLitter(b.dataset.editLitter)); }); });
      $$('[data-add-puppy]').forEach(function (b) { b.addEventListener('click', function () { puppyDrawer(null, b.dataset.addPuppy); }); });
      $$('[data-edit-puppy]').forEach(function (b) { b.addEventListener('click', function () { puppyDrawer(findPuppy(b.dataset.editPuppy)); }); });
      $$('[data-add-many]').forEach(function (b) { b.addEventListener('click', function () { manyDrawer(findLitter(b.dataset.addMany)); }); });
      // Workplan A12. #/litters?photos=<puppy> opens that puppy at its photos. The reminder emails
      // and the banner link here. The address goes back to #/litters without a second render.
      var want = /(?:^|&)photos=([\w-]+)/.exec(state.route.split('?')[1] || '');
      if (want && findPuppy(want[1])) {
        history.replaceState(null, '', '#/litters');
        state.route = 'litters';
        puppyDrawer(findPuppy(want[1]));
        var sec = $('#photo-step');
        if (sec) { sec.scrollIntoView({ block: 'start' }); var lab = $('label[for=ph-input]', sec); if (lab) lab.focus(); }
      }
      // Plan P2.4. Placed or available straight from the list, and a copy of a puppy in one press.
      $$('[data-avail]').forEach(function (b) {
        b.addEventListener('click', function () {
          var x = findPuppy(b.dataset.avail);
          b.disabled = true;
          api('PUT', '/api/puppies/' + x.id + '/availability', { availability: b.dataset.to, version: x.version })
            .then(function (r) { toast((r && r.message) || x.name + (b.dataset.to === 'placed' ? ' marked placed' : ' marked available')); litters(); })
            .catch(function (err) { b.disabled = false; if (!err.asked) toast(err.message); });
        });
      });
      $$('[data-remove-puppy]').forEach(function (b) {
        b.addEventListener('click', function () {
          var x = findPuppy(b.dataset.removePuppy);
          if (!pcConfirm(b, 'Remove ' + x.name + ' from your listings?', { yes: 'Remove', danger: true })) return;
          b.disabled = true;
          api('POST', '/api/puppies/' + x.id + '/archive', {}).then(function () { toast(x.name + ' removed'); litters(); })
            .catch(function (err) { b.disabled = false; toast(err.message); });
        });
      });
      $$('[data-remove-litter]').forEach(function (b) {
        b.addEventListener('click', function () {
          if (!pcConfirm(b, 'Remove this litter and every puppy in it from your listings? Placed puppies leave the site with it.', { yes: 'Remove litter', danger: true })) return;
          b.disabled = true;
          api('POST', '/api/litters/' + b.dataset.removeLitter + '/archive', {}).then(function () { toast('Litter removed'); litters(); })
            .catch(function (err) { b.disabled = false; toast(err.message); });
        });
      });
      $$('[data-dup]').forEach(function (b) {
        b.addEventListener('click', function () {
          var x = findPuppy(b.dataset.dup);
          b.disabled = true;
          api('POST', '/api/puppies/' + x.id + '/duplicate', {})
            .then(function (r) { toast('Copied ' + x.name + '. Add its photos next.'); return loadListings().then(function () { litters(); puppyDrawer(findPuppy(r.id)); }); })
            .catch(function (err) { b.disabled = false; toast(err.message); });
        });
      });
    });
  }

  /* Plan P2.4. A whole litter in one step. Each puppy gets a plain name to change later, and
     the shared price, deposit and color can be changed puppy by puppy afterwards. */
  function manyDrawer(l) {
    function n(name, label) {
      return '<div class="field"><label for="m-' + name + '">' + esc(label) + '</label><input id="m-' + name + '" name="' + name + '" type="number" min="0" max="15" step="1" inputmode="numeric" value=""></div>';
    }
    openDrawer('Add several puppies',
      '<p class="muted small">' + esc(l.breed_name) + ' litter. Puppies are named Girl 1, Boy 1 or Puppy 1 and so on, and you can rename each one and add its photos afterwards.</p>' +
      '<form id="many" novalidate><div class="grid-3">' + n('girls', 'Girls') + n('boys', 'Boys') + n('unknown', 'Not sure yet') + '</div>' +
      '<div class="grid-2"><div class="field"><label for="m-price">Price for each ($)</label><input id="m-price" name="price" type="text" inputmode="decimal" required></div>' +
      '<div class="field"><label for="m-dep">Deposit for each ($)</label><input id="m-dep" name="deposit" type="text" inputmode="decimal"></div></div>' +
      colorField('m', '', breedOfLitter(l.id), '', 'Optional. Leave it blank if the colors differ.') +
      '<div class="btn-row"><button class="btn btn-primary" type="submit">Add puppies</button></div></form>',
      function (d) {
        var form = $('#many', d);
        form.addEventListener('submit', function (e) {
          e.preventDefault();
          var body = formData(form);
          api('POST', '/api/litters/' + l.id + '/puppies', body)
            .then(function (r) { drawerBack(); toast(plural(r.ids.length, 'puppy', 'puppies') + ' added. Add photos to each one next.'); litters(); })
            .catch(function (err) { showError(form, err); });
        });
      });
  }

  function findLitter(id) { return state.listings.litters.filter(function (l) { return l.id === id; })[0]; }
  function findPuppy(id) {
    var out = null;
    state.listings.litters.forEach(function (l) { l.puppies.forEach(function (x) { if (x.id === id) out = x; }); });
    return out;
  }

  // Workplan A19. The saved moms and dads to pick from. A removed one stays on a litter that has it.
  function parentName(id) { var p = ((state.listings && state.listings.parents) || []).filter(function (x) { return x.id === id; })[0]; return p ? p.name : ''; }
  /* Alex, 2026-12-23, from Hope and Mary. Mom and Dad, each with a button that adds a missing one
     without leaving the form. The parents are optional everywhere. */
  function parentPickers(l, canEdit) {
    var all = (state.listings && state.listings.parents) || [];
    function pick(col, sex, label) {
      var cur = (l && l[col]) || '';
      var opts = all.filter(function (p) { return p.sex === sex && (!p.archived_at || p.id === cur); });
      return '<div class="pp"><div class="field"><label for="l-' + col + '">' + label + '</label><select id="l-' + col + '" name="' + col + '" data-was="' + esc(cur) + '"' + (canEdit ? '' : ' disabled') + '><option value="">Not chosen</option>' +
        opts.map(function (p) { return '<option value="' + esc(p.id) + '"' + (p.id === cur ? ' selected' : '') + '>' + esc(p.name) + '</option>'; }).join('') + '</select></div>' +
        (canEdit ? '<button type="button" class="btn" data-add-parent="' + sex + '">Add a ' + label.toLowerCase() + '</button>' : '') + '</div>';
    }
    return '<div class="par-box"><div class="par2">' + pick('mom_id', 'female', 'Mom') + pick('dad_id', 'male', 'Dad') + '</div></div>';
  }
  var PARENTS_HINT = 'Parents are optional, and you can add them later. Families see both on every puppy page.';
  /* The breed to start a new parent on: the litter's, only when it is one breed. A cross has parents of
     other breeds, and a breed with no test program on file could be either, so both stay blank. */
  function parentBreed(br) {
    var c = br && catalogFor(br.slug);
    return c && !c.general && c.sources.length === 1 ? c.slug : '';
  }
  /* Add a mom and Add a dad, on the form's own pickers. info() says, at the time of the press, which
     litter it is for and where saving goes back to: { litter, back, breed }. */
  function wireParentAdds(d, form, info) {
    // Fetched now, so the first press opens the form at once.
    if (!state.parents) loadParents().catch(function () { /* the press tries again and says why */ });
    d.addEventListener('click', function (e) {
      var b = e.target.closest('[data-add-parent]');
      if (!b) return;
      var sex = b.dataset.addParent, col = sex === 'female' ? 'mom_id' : 'dad_id';
      (state.parents ? Promise.resolve() : loadParents()).then(function () {
        if (!form.isConnected) return;
        var at = info();
        parentDrawer(null, sex, { litter: at.litter, back: at.back, breed: parentBreed(at.breed),
          // True while this form is the one waiting underneath.
          here: function () { var t = drawerStack[drawerStack.length - 1]; return !!t && !!t.node && t.node.contains(form); },
          pick: function (p) {
            var list = (state.listings && state.listings.parents) || [], had = list.filter(function (q) { return q.id === p.id; })[0];
            if (had) had.name = p.name;
            else { list.push({ id: p.id, name: p.name, sex: sex, archived_at: null }); list.sort(function (a, c) { return a.name < c.name ? -1 : a.name > c.name ? 1 : 0; }); }
            var sel = $('[name=' + col + ']', form), o = $$('option', sel).filter(function (q) { return q.value === p.id; })[0];
            if (!o) { o = document.createElement('option'); o.value = p.id; sel.appendChild(o); }
            o.textContent = p.name;
            sel.value = p.id;
            sel.dispatchEvent(new Event('change', { bubbles: true }));
          } });
      }).catch(function (err) { toast(err.message); });
    });
  }

  // The same rule the server holds (lib/store.js litterFields), said before the save is sent.
  function datesWrong(born, ready) {
    return born && ready && ready < born ? 'The go-home date is before the birth date. Check the year on both dates.' : '';
  }

  function litterDrawer(l) {
    var opts = state.breeds.map(function (b) { return '<option value="' + esc(b.id) + '"' + (l && l.breed_id === b.id ? ' selected' : '') + '>' + esc(b.name) + '</option>'; }).join('');
    openDrawer(l ? 'Edit litter' : 'Add a litter',
      '<form id="litter" novalidate>' + (l ? '<input type="hidden" name="version" value="' + esc(l.version) + '">' : '') +
      '<div class="field"><label for="l-breed">Breed</label><select id="l-breed" name="breed_id" required><option value="">Choose a breed</option>' + opts + '</select></div>' +
      '<div class="grid-2"><div class="field"><label for="l-born">Born</label><input id="l-born" name="born_on" type="date" value="' + esc(l ? l.born_on : '') + '"></div>' +
      '<div class="field"><label for="l-ready">Ready to go home</label><input id="l-ready" name="ready_on" type="date" value="' + esc(l ? l.ready_on : '') + '"></div></div>' +
      '<div class="grid-2"><div class="field"><label for="l-mom">Mom\'s weight (lb)</label><input id="l-mom" name="mom_weight_lb" type="number" min="0" step="0.1" value="' + esc(l ? l.mom_weight_lb : '') + '"></div>' +
      '<div class="field"><label for="l-dad">Dad\'s weight (lb)</label><input id="l-dad" name="dad_weight_lb" type="number" min="0" step="0.1" value="' + esc(l ? l.dad_weight_lb : '') + '"></div></div>' +
      parentPickers(l, drafting(state.me)) + '<p class="hint" style="margin:.5rem 0 1rem">' + PARENTS_HINT + '</p>' +
      '<div class="field"><label for="l-desc">About this litter</label><textarea id="l-desc" name="description">' + esc(l ? l.description : '') + '</textarea></div>' +
      '<div class="btn-row"><button class="btn btn-primary" type="submit">' + (l ? 'Save litter' : 'Add litter') + '</button></div></form>' +
      (l ? litterPups(l, drafting(state.me)) + dangerZone('archive-litter', 'Remove litter') : ''),
      function (d) {
        var form = $('#litter', d);
        breedSearch($('#l-breed', d));
        wireParentAdds(d, form, function () {
          var b = breedById($('#l-breed', d).value);
          return { litter: (l ? 'the ' : 'the new ') + (b ? b.name + ' ' : '') + 'litter' + (l && l.born_on ? ' born ' + day(l.born_on) : ''), back: 'the litter', breed: b };
        });
        form.addEventListener('submit', function (e) {
          e.preventDefault();
          var body = formData(form);
          var wrong = datesWrong(body.born_on, body.ready_on);
          if (wrong) { showError(form, new Error(wrong)); $('#l-ready', d).focus(); return; }
          (l ? api('PUT', '/api/litters/' + l.id, body) : api('POST', '/api/litters', body))
            .then(function () { drawerBack(); toast(l ? 'Litter saved' : 'Litter added'); litters(); })
            .catch(function (err) { showError(form, err); });
        });
        var ar = $('#archive-litter', d);
        if (ar) ar.addEventListener('click', function () {
          if (!pcConfirm(ar, 'Remove this litter and every puppy in it from your listings? Placed puppies leave the site with it.', { yes: 'Remove litter', danger: true })) return;
          api('POST', '/api/litters/' + l.id + '/archive', {}).then(function () { drawerBack(); toast('Litter removed'); litters(); }).catch(function (err) { showError(form, err); });
        });
        if (!l) return;
        // Alex, 2026-12-11, from Hope. A puppy opened from here comes back here after Save or Cancel.
        var here = function () { return loadListings().then(function () { var l2 = findLitter(l.id); if (l2 && !l2.archived_at) litterDrawer(l2); else closeDrawer(); }); };
        $$('[data-lp-edit]', d).forEach(function (b) { b.addEventListener('click', function () { puppyDrawer(findPuppy(b.dataset.lpEdit), null, here); }); });
        var add = $('[data-lp-add]', d); if (add) add.addEventListener('click', function () { puppyDrawer(null, l.id, here); });
      });
  }
  function litterPups(l, canEdit) {
    var pups = (l.puppies || []).filter(function (x) { return x.publication_state !== 'archived' && !x.archived_at; });
    return pn('Puppies in this litter',
      pups.length ? '<ul class="lit-pups">' + pups.map(function (x) {
        return '<li><b>' + esc(x.name) + '</b><span class="chips">' + puppyChips(x) + '</span><button type="button" class="btn btn-sm" data-lp-edit="' + esc(x.id) + '">' + (canEdit ? 'Edit' : 'View') + '</button></li>';
      }).join('') + '</ul>' : '<p class="hint" style="margin:0">No puppies in this litter yet.</p>',
      (pups.length ? pnCount(pups.length) : '') + PN_SP + (canEdit ? '<button type="button" class="btn btn-sm" data-lp-add>Add a puppy</button>' : ''));
  }

  // The breed's suggested colors and coat types (migrations/0009), offered in the editor. A breeder
  // can still type any color; the coat choice appears only for breeds with more than one coat.
  function breedOfLitter(id) {
    var lit = ((state.listings && state.listings.litters) || []).filter(function (l) { return l.id === id; })[0];
    return lit ? breedById(lit.breed_id) : null;
  }
  function breedById(id) { return state.breeds.filter(function (b) { return b.id === id; })[0] || null; }
  function colorField(idp, value, br, dis, hint) {
    var opts = br && br.colors && br.colors.length ? br.colors : [];
    return '<div class="field"><label for="' + idp + '-color">Color</label><input id="' + idp + '-color" name="color" type="text" autocomplete="off"' +
      (opts.length ? ' list="' + idp + '-colors"' : '') + ' value="' + esc(value || '') + '"' + (dis || '') + '>' +
      (opts.length ? '<datalist id="' + idp + '-colors">' + opts.map(function (c) { return '<option value="' + esc(c) + '">'; }).join('') + '</datalist>' : '') +
      '<div class="hint">' + (hint || (opts.length ? 'Pick a suggestion or type your own.' : 'Optional.')) + '</div></div>';
  }
  function coatField(value, br, dis) {
    if (!br || !br.coats || !br.coats.length) return '';
    var opts = br.coats.slice();
    if (value && opts.indexOf(value) < 0) opts.push(value);
    return '<div class="field"><label for="p-coat">Coat type</label><select id="p-coat" name="coat"' + (dis || '') + '><option value="">Not set</option>' +
      opts.map(function (c) { return '<option' + (c === value ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select></div>';
  }

  /* Alex, 2026-10-31. One page for a new puppy, mom or dad: the photo and document sections sit
     beside the fields from the start. Choosing a file on a record that is not saved yet saves it
     first, then the drawer reopens as the saved record and the same file goes up through the
     normal upload, so there is no second step to find. */
  /* Alex, 2026-12-18, from Mary. Photos, a video or documents can be chosen on a new record in any
     order. When the fields a save needs are filled, choosing one saves the record and uploads it.
     Until then the files wait on the record, a note says so, and they upload with the first save,
     whichever button makes it. A save that fails keeps them waiting. */
  /* Alex, 2026-12-23. The waiting files stay on their own form (form.queued) until its save has worked,
     and are handed to the saved record by name, so a mom's files can never land on the puppy under her. */
  function missingFields(form) {
    return $$('[required]', form).filter(function (el) { return !String(el.value || '').trim(); }).map(function (el) {
      // A breed box is searched by typing, which moves its label to the search field (combo.js).
      var l = (el.id ? $('label[for="' + el.id + '"]', form) : null) || (el.closest('.field') && $('label', el.closest('.field')));
      return l ? l.textContent.trim() : el.name;
    });
  }
  /* wait(), when given, says the files should wait for the save button even with every field filled. */
  function saveFirstUploads(d, form, wait) {
    form.queued = [];
    var note = $('.new-upload-held', d);
    function show() {
      if (!note) return;
      var n = form.queued.reduce(function (a, q) { return a + q.files.length; }, 0);
      var miss = missingFields(form);
      note.hidden = !n;
      note.textContent = n ? plural(n, 'file') + (n === 1 ? ' is' : ' are') + ' waiting and will upload when you save' +
        (miss.length ? '. Still needed to save: ' + miss.join(', ') + '.' : '.') : '';
    }
    form.addEventListener('input', show);
    $$('.d-side input[type=file], .new-uploads input[type=file]', d).forEach(function (input) {
      input.addEventListener('change', function () {
        var files = Array.prototype.slice.call(input.files || []);
        if (!files.length) return;
        var own = input.closest('form'), fields = {};
        if (own && own !== form) $$('select, input[type=text], input[type=radio]:checked', own).forEach(function (el) { if (el.name) fields[el.name] = el.value; });
        var sel = '#' + input.id, q = form.queued.filter(function (e) { return e.sel === sel; })[0];
        // A field that takes one file keeps the last one chosen.
        if (q) { q.files = input.multiple ? q.files.concat(files) : files; Object.keys(fields).forEach(function (k) { q.fields[k] = fields[k]; }); }
        else form.queued.push({ sel: sel, files: files, fields: fields });
        try { input.value = ''; } catch (e) { /* the same file can still be chosen again */ }
        show();
        if (!missingFields(form).length && !(wait && wait())) { if (form.requestSubmit) form.requestSubmit(); else form.dispatchEvent(new Event('submit', { cancelable: true })); }
      });
    });
  }
  /* Resolves when every file is up, with a line for each that was not. */
  function carryUpload(d, list) {
    return Promise.all((list || []).map(function (p) {
      var input = $(p.sel, d);
      if (!input) return '';
      var own = input.closest('form');
      if (own) Object.keys(p.fields).forEach(function (k) {
        $$('[name="' + k + '"]', own).forEach(function (el) { if (el.type === 'radio') el.checked = el.value === p.fields[k]; else el.value = p.fields[k]; });
      });
      try {
        var dt = new DataTransfer(); p.files.forEach(function (f) { dt.items.add(f); });
        input.files = dt.files;
        input.work = null;
        input.dispatchEvent(new Event('change'));
      } catch (e) { toast('Saved. Choose the file again to upload it.'); return 'Choose the file again to upload it.'; }
      return input.work;
    })).then(function (said) { return said.filter(Boolean); });
  }
  var NEW_UPLOAD_NOTE = '<p class="hint new-upload-note">You can choose photos, a video or documents at any point. They upload as soon as the record is saved.</p>' +
    '<p class="hint new-upload-held" role="status" hidden></p>';

  /* Alex, 2026-11-18, after Mary's first evening adding parents and puppies. A photo, Face or
     document change on a saved record redraws the drawer from the server, and that threw away
     anything typed or filled from a document on the left that was not saved yet. Before the redraw
     the unsaved form is noted, and after it the same values, the "from your document" marks and the
     held documents go back in. A save marks the form so its redraw starts from the saved record. */
  function takeEdits(sel, id) {
    var form = $(sel);
    if (!form || !id || form.dataset.rec !== String(id) || form.dataset.saved) return null;
    var vals = [];
    $$('input, select, textarea', form).forEach(function (el) {
      if (!el.name || el.type === 'file' || el.name === 'version') return;
      if (el.type === 'hidden' && el.name !== 'availability') return;
      // A mom or dad counts as typed only when it was changed here, so a redraw shows the litter as it is now.
      if (el.dataset.was != null && el.value === el.dataset.was) return;
      var check = el.type === 'checkbox' || el.type === 'radio';
      vals.push({ name: el.name, value: el.value, check: check, on: check && el.checked, tag: el.tagName,
        marked: check ? !!el.closest('.prefilled-check') : !!el.closest('.prefilled') });
    });
    return { sel: sel, id: String(id), litter: form.dataset.litter, vals: vals, held: form.heldDocs || [] };
  }
  function restoreEdits(d, form, kept) {
    if (!kept || !form || form.dataset.rec !== kept.id) return;
    // A puppy moved to another litter leaves unsaved parent picks behind with the old one.
    if (kept.litter !== form.dataset.litter) kept.vals = kept.vals.filter(function (v) { return v.name !== 'mom_id' && v.name !== 'dad_id'; });
    var find = function (v) { return $$('[name="' + v.name + '"]', form).filter(function (el) { return !v.check || el.value === v.value; })[0]; };
    // The breed first, because choosing it redraws the health test list the tests are ticked in.
    kept.vals.sort(function (a, b) { return (b.name === 'breed') - (a.name === 'breed'); }).forEach(function (v) {
      var el = find(v);
      if (!el || el.disabled) return;
      if (v.check) { el.checked = v.on; return; }
      if (el.value === v.value) return;
      el.value = v.value;
      if (el.tagName === 'SELECT') el.dispatchEvent(new Event('change'));
    });
    // A health test ticked from a document can sit outside the breed's own list, so the list is drawn with every kept tick.
    var slot = $('#pa-tests-slot', d), breedSel = $('#pa-breed', d);
    if (slot) {
      slot.innerHTML = testPicks(breedSel ? breedSel.value : '', kept.vals.filter(function (v) { return v.name === 'test' && v.on; }).map(function (v) { return v.value; }), '');
    }
    var av = kept.vals.filter(function (v) { return v.name === 'availability'; })[0];
    if (av) $$('[data-av]', d).forEach(function (b) { var on = b.dataset.av === av.value; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
    kept.vals.forEach(function (v) {
      if (!v.marked) return;
      var el = find(v);
      if (el) markFilled(el, v.check ? el.closest('fieldset') : null);
    });
    form.heldDocs = kept.held;
    form.dispatchEvent(new Event('input'));
  }

  /* Alex, 2026-10-31, after the Wix listing form: what a puppy comes with, ticked from a list rather
     than typed line by line, with a box for anything else. Saved as the same list as before. */
  var INCLUDE_GROUPS = [
    ['Health', ['Veterinary exam', 'Health certificate', 'Health guarantee', 'Current vaccinations', 'Dewormed', 'Microchipped', 'Parents health tested', 'Genetic (DNA) testing']],
    ['Registration and lines', ['Registered', 'Registrable', 'Pedigree', 'Champion bloodline', 'Champion sired', 'Show quality']],
    ['Goes home with', ['Puppy starter kit', 'Food sample', 'Blanket or toy', 'Crate training started', 'Potty training started', 'Raised with children', 'Raised with other pets']],
    ['Pickup and delivery', ['Available for on-site pickup', 'Available for local delivery', 'Available for shipping']],
  ];
  function includesField(list, dis) {
    var known = {}, picked = {};
    INCLUDE_GROUPS.forEach(function (g) { g[1].forEach(function (o) { known[o.toLowerCase()] = o; }); });
    // Alex, 2026-11-02, renamed from the longer wording. A puppy saved with it shows the new box ticked and saves the new name.
    known['blanket or toy with the litter scent'] = 'Blanket or toy';
    var other = [];
    (list || []).forEach(function (v) { var k = known[String(v).toLowerCase()]; if (k) picked[k] = true; else other.push(v); });
    // Alex, 2026-12-06, from the approved editor. Tap-on labels in four groups. The saved wording
    // stays the same, and the pickup choices show shorter.
    return '<fieldset class="includes-field"><legend class="sr">Comes with</legend><div class="cw">' + INCLUDE_GROUPS.map(function (g) {
      return '<div class="cw-group"><p class="cw-title">' + esc(g[0]) + '</p><div class="chips-pick">' + g[1].map(function (o) {
        return '<label class="chip-pick"><input type="checkbox" name="inc" value="' + esc(o) + '"' + (picked[o] ? ' checked' : '') + dis + '><span>' + esc(INCLUDE_SHORT[o] || o) + '</span></label>';
      }).join('') + '</div></div>';
    }).join('') + '</div>' +
      '<div class="field" style="margin:.7rem 0 0"><label for="p-inc">Anything else it comes with</label><textarea id="p-inc" name="includes" rows="2" placeholder="One item per line, such as a collar and leash"' + dis + '>' + esc(other.join('\n')) + '</textarea></div></fieldset>';
  }
  var INCLUDE_SHORT = { 'Available for on-site pickup': 'On-site pickup', 'Available for local delivery': 'Local delivery', 'Available for shipping': 'Shipping' };

  /* Alex, 2026-12-23, from Hope and Mary. The first panel of the puppy editor. A new puppy goes in a
     litter the kennel has or a new one made with it, and a saved puppy shows the litter it is in.
     Both pick the mom and dad here, and a missing one is added without leaving the puppy. */
  function litterPanel(x, lit, canEdit) {
    if (x) {
      if (!lit) return '';
      var n = pupCount(lit);
      return pn('Litter and parents', '<p>' + esc(lit.breed_name) + ' litter, ' + (lit.born_on ? 'born ' + esc(day(lit.born_on)) : 'with no birth date yet') + ', with ' + plural(n, 'puppy', 'puppies') + '.</p>' +
        parentPickers(lit, canEdit) + '<p class="hint">' + (n > 1 ? 'Littermates share their parents, so a change here shows on all ' + n + ' puppies in this litter.' : PARENTS_HINT) + '</p>', '', 'lit-pn');
    }
    var active = state.listings.litters.filter(function (l) { return !l.archived_at; });
    var isNew = !active.length;
    var only = lit || (active.length === 1 ? active[0] : null);
    return pn('Litter',
      (active.length ? '<div class="seg seg-2" role="group" aria-label="Which litter">' + [['old', 'Existing litter'], ['new', 'New litter']].map(function (o) {
        return '<button type="button" data-lit-mode="' + o[0] + '" class="' + (o[0] === 'old' ? 'on' : '') + '" aria-pressed="' + (o[0] === 'old') + '">' + o[1] + '</button>';
      }).join('') + '</div>' : '') +
      '<div data-lit="old"' + (isNew ? ' hidden' : '') + '><div class="field"><label for="p-lit">Which litter</label><select id="p-lit" name="litter_id"><option value="">Choose a litter</option>' +
        active.map(function (l) { return '<option value="' + esc(l.id) + '"' + (l === only ? ' selected' : '') + '>' + esc(litterLabel(l, true)) + '</option>'; }).join('') + '</select></div></div>' +
      '<div class="lit-box" data-lit="new"' + (isNew ? '' : ' hidden') + '><div class="lit3">' +
        '<div class="field"><label for="p-breed">Breed</label><select id="p-breed" name="breed_id"><option value="">Choose a breed</option>' +
          state.breeds.map(function (b) { return '<option value="' + esc(b.id) + '">' + esc(b.name) + '</option>'; }).join('') + '</select></div>' +
        '<div class="field"><label for="p-born">Born</label><input id="p-born" name="born_on" type="date"></div>' +
        '<div class="field"><label for="p-ready">Ready to go home</label><input id="p-ready" name="ready_on" type="date"></div></div></div>' +
      '<div data-lit-parents></div><p class="hint" data-lit-hint></p>', '', 'lit-pn');
  }
  /* Runs the panel for a new puppy. changed() is called whenever the litter or its breed changes. */
  function wireLitterPanel(d, form, changed) {
    var old = $('#p-lit', form), breed = $('#p-breed', form), slot = $('[data-lit-parents]', form), hint = $('[data-lit-hint]', form);
    var mode = $('[data-lit-mode]', form) ? 'old' : 'new', shown = null, picks = {};
    function lit() { return mode === 'old' ? findLitter(old.value) || null : null; }
    function val(col) { var s = $('[name=' + col + ']', slot); return s ? s.value : ''; }
    var P = {
      mode: function () { return mode; },
      lit: lit,
      breed: function () { var l = lit(); return mode === 'new' ? breedById(breed.value) : l ? breedById(l.breed_id) : null; },
      // The litter as the form has it now, for the prompts.
      now: function () {
        var l = lit();
        if (mode === 'old' && !l) return null;
        return { mom_id: val('mom_id'), dad_id: val('dad_id'), born_on: l ? l.born_on : $('#p-born', form).value };
      },
      // Whether saving does more than add this puppy, so a chosen photo waits for Add puppy.
      more: function () { return mode === 'new' || $$('select', slot).some(function (s) { return s.value !== s.dataset.was; }); },
      body: function () {
        var l = lit(), p = { mom_id: val('mom_id'), dad_id: val('dad_id') };
        if (mode === 'new') return { new_litter: { breed_id: breed.value, born_on: $('#p-born', form).value, ready_on: $('#p-ready', form).value, mom_id: p.mom_id, dad_id: p.dad_id } };
        if (P.more()) { p.version = l.version; return { litter_id: l.id, parents: p }; }
        return { litter_id: l ? l.id : '' };
      },
      // The kennel's litters of the same breed and birth date as the new one.
      same: function () {
        var born = $('#p-born', form).value;
        return mode === 'new' && born && breed.value ? state.listings.litters.filter(function (l) { return !l.archived_at && l.breed_id === breed.value && l.born_on === born; }) : [];
      },
      // To a litter already there. Parents picked for the new one fill only what that litter lacks.
      use: function (l) {
        var p = { mom_id: val('mom_id'), dad_id: val('dad_id') };
        if (l) { picks[l.id] = { mom_id: l.mom_id || p.mom_id, dad_id: l.dad_id || p.dad_id }; }
        old.value = l ? l.id : '';
        set('old');
        old.focus();
      }
    };
    function sync() {
      var l = lit(), key = mode === 'new' ? 'new' : l ? l.id : '';
      if (key !== shown) {
        if (shown) picks[shown] = { mom_id: val('mom_id'), dad_id: val('dad_id') };
        shown = key;
        slot.innerHTML = key ? parentPickers(l, true) : '';
        if (key && picks[key]) ['mom_id', 'dad_id'].forEach(function (c) { $('[name=' + c + ']', slot).value = picks[key][c]; });
        var n = l ? pupCount(l) : 0;
        hint.textContent = !key ? 'Choose the litter this puppy is in, or press New litter to add one.'
          : n ? 'Littermates share their parents, so a change here also shows on the ' + (n === 1 ? 'puppy' : n + ' puppies') + ' already in this litter.' : PARENTS_HINT;
      }
      old.required = mode === 'old'; breed.required = mode === 'new';
      $$('[data-lit]', form).forEach(function (el) { el.hidden = el.dataset.lit !== mode; });
      $$('[data-lit-mode]', form).forEach(function (b) { var on = b.dataset.litMode === mode; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); });
      changed();
      form.dispatchEvent(new Event('input'));
    }
    function set(m) { mode = m; sync(); }
    $$('[data-lit-mode]', form).forEach(function (b) { b.addEventListener('click', function () { set(b.dataset.litMode); }); });
    old.addEventListener('change', sync); breed.addEventListener('change', sync);
    breedSearch(breed);
    P.start = sync;
    return P;
  }
  function requestKey() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    return Array.prototype.map.call(crypto.getRandomValues(new Uint8Array(16)), function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
  }

  function puppyDrawer(x, litterId, from, carry) {
    var canEdit = drafting(state.me);
    var dis = canEdit ? '' : ' disabled';
    var br = breedOfLitter(x ? x.litter_id : litterId);
    var kept = takeEdits('#puppy', x && x.id);
    function seg(val) {
      return '<div class="seg" role="group" aria-label="Status">' + [['available', 'Available'], ['pending', 'Pending'], ['placed', 'Placed']].map(function (o) {
        return '<button type="button" data-av="' + o[0] + '" class="' + ((x ? x.availability : 'available') === o[0] ? 'on' : '') + '" aria-pressed="' + ((x ? x.availability : 'available') === o[0]) + '"' + dis + '>' + o[1] + '</button>';
      }).join('') + '</div><input type="hidden" name="availability" value="' + esc(x ? x.availability : 'available') + '">';
    }
    /* Alex, 2026-12-06. The layout Amber approved on December 3, 2026: the puppy's details on the
       left and its photos, video and documents on the right, each part in its own panel, with Save,
       Cancel and Remove puppy in a bar pinned to the bottom. */
    var lit = findLitter(x ? x.litter_id : litterId);
    var who = x ? x.name : 'this puppy';
    var stHint = function (av) {
      return av === 'placed' ? 'Placed puppies stay on the site in their litter, marked placed.'
        : 'Families can pay the deposit from the puppy\'s page once Take payments online is on, on your Account page.';
    };
    var okNow = canEdit && x && !qualityGaps(x, lit, null).length;
    var head = '<div class="dh-who"><span class="dh-k">' + esc([x && br && br.name, x && x.sex ? (x.sex === 'female' ? 'Female' : 'Male') : ''].filter(Boolean).join(' · ') || (x ? 'Puppy' : 'New puppy')) + '</span>' +
        '<h2>' + esc(x ? x.name : 'Add a puppy') + '</h2></div>' +
      (x ? '<span class="dh-pills">' + puppyChips(x) + '<span class="pill pill-good" id="q-pill"' + (okNow ? '' : ' hidden') + '>Has what families look for</span></span>' : '') + PN_SP +
      (x && x.site_url ? '<a class="dh-link" href="' + esc(x.site_url) + '" target="_blank" rel="noopener">View on the site</a>' : '') +
      '<button class="dh-close" type="button" data-close>Close</button>';
    var foot = canEdit ? (x ? '<button class="btn-x" type="button" id="archive-puppy">Remove puppy</button>' : '') + PN_SP +
        (x && x.is_public ? '<span class="hint df-note">Saved changes show on the site within a few minutes.</span>' : '') +
        '<button class="btn" type="button" data-close>Cancel</button><button class="btn btn-primary" type="submit" form="puppy">' + (x ? 'Save' : 'Add puppy') + '</button>'
      : '<span class="pn-sp"></span><button class="btn" type="button" data-close>Close</button>';
    openDrawer(x ? x.name : 'Add a puppy',
      (x ? standingLine(x) : '') +
      // Automated listing (migrations/0130). This puppy came from the kennel's own website editor.
      (x && x.source_id ? '<p class="hint" id="auto-note">This puppy was listed from your website editor. Its price, its deposit, its photos and whether it has gone home follow the editor, so change those there. Everything else is yours to edit here.</p>' : '') +
      '<form id="puppy" novalidate data-rec="' + esc(x ? x.id : '') + '" data-litter="' + esc(x ? x.litter_id : '') + '">' + (x ? '<input type="hidden" name="version" value="' + esc(x.version) + '">' : '') +
      litterPanel(x, lit, canEdit) +
      // A saved puppy fills its fields from Upload documents, beside its documents.
      (canEdit && !x ? prefillBox('puppy', 'puppy') : '') +
      pn('The puppy',
        '<div class="pe-row pe-rs"><div class="field"><label for="p-name">Name</label><input id="p-name" name="name" type="text" value="' + esc(x ? x.name : '') + '" required' + dis + '></div>' +
        '<div class="field"><label for="p-sex">Sex</label><select id="p-sex" name="sex"' + dis + '><option value="">Not set</option><option value="female"' + (x && x.sex === 'female' ? ' selected' : '') + '>Female</option><option value="male"' + (x && x.sex === 'male' ? ' selected' : '') + '>Male</option></select></div>' +
        colorField('p', x ? x.color : '', br, dis) + '</div><div class="coat-slot">' + coatField(x ? x.coat : '', br, dis) + '</div>' +
        '<div class="pe-row pe-rs"><div class="field"><label id="p-st-l">Status</label>' + seg() + '</div>' +
        '<div class="field"><label for="p-price">Price</label><span class="money"><input id="p-price" name="price" type="text" inputmode="decimal" value="' + esc(x ? dollars(x.price_cents) : '') + '" required' + dis + '></span></div>' +
        '<div class="field"><label for="p-dep">Deposit</label><span class="money"><input id="p-dep" name="deposit" type="text" inputmode="decimal" value="' + esc(x ? dollars(x.deposit_cents) : '') + '"' + dis + '></span></div></div>' +
        '<p class="hint pe-hint" id="st-hint">' + esc(stHint(x ? x.availability : 'available')) + '</p>') +
      pn('About ' + esc(who),
        '<div class="field"><label for="p-desc">Description</label><textarea id="p-desc" name="description" rows="5"' + dis + '>' + esc(x ? x.description : '') + '</textarea></div>' +
        // Alex, 2026-11-27, from Hope. Its own heading on the puppy page.
        '<div class="field"><label for="p-social">Socialization</label><textarea id="p-social" name="socialization" rows="2" placeholder="Children, other dogs, car rides, grooming"' + dis + '>' + esc(x ? x.socialization : '') + '</textarea></div>') +
      pn('Comes with', includesField(x ? x.includes : [], dis), PN_SP + '<span class="hint" id="inc-n"></span>') +
      '</form>' +
      (canEdit && x ? moveBox(x) : '') +
      /* Alex, 2026-12-19. Each panel keeps one column at every width, so nothing moves between them
         as the window changes. The left holds what families read about the puppy, and the right the
         prompts, the next step to list, photos, video, documents, guarantee, the link to the breeder's site and the folded
         details, which keeps the two columns close in height. The fields on the right belong to the
         form through the form attribute. Under 1,200px wide the right column follows the left. */
      SPLIT +
      (canEdit ? '<div id="quality" aria-live="polite">' + gapsBox(x, lit, null) + '</div>' : '') +
      (canEdit && x ? payNext(x) : '') +
      (x ? photoSection(x, canEdit) + videoSection(x, canEdit) + docSection(x.documents || [], canEdit, 'puppy', true) + signingSection(x, canEdit)
        // Alex, 2026-11-27. A video can be chosen before the first save, which saves the puppy and then uploads it.
        : canEdit ? NEW_UPLOAD_NOTE + photoSection({ photos: [], name: 'this puppy' }, true) + videoSection({ videos: [], name: 'this puppy' }, true) + docSection([], true, 'puppy') : '') +
      '<div class="pf-ext">' + linkFields(x, dis + ' form="puppy"') + detailFields(x, dis + ' form="puppy"') + '</div>',
      function (d) {
        var form = $('#puppy', d), prefillOpts = { litter: x ? x.litter_id : litterId }, panel = null;
        if (!x && canEdit) {
          /* The color suggestions, the coat type and what a document can fill follow the litter's breed. */
          var shownBreed, coatPick = '';
          panel = wireLitterPanel(d, form, function () {
            var b = panel.breed(), id = b ? b.id : '', l = panel.lit();
            prefillOpts.litter = l ? l.id : ''; prefillOpts.breed = l ? '' : id;
            if (id === shownBreed) return;
            shownBreed = id;
            var kick = $('.dh-k', d); if (kick) kick.textContent = b ? 'New puppy \u00b7 ' + b.name : 'New puppy';
            var box = document.createElement('div'), c = $('#p-color', d), f = c.closest('.field'), marked = f.classList.contains('prefilled');
            box.innerHTML = colorField('p', c.value, b, '');
            f.replaceWith(box.firstChild);
            if (marked) markFilled($('#p-color', d));
            var coat = $('#p-coat', d); if (coat) coatPick = coat.value;
            $('.coat-slot', d).innerHTML = coatField(b && b.coats && b.coats.indexOf(coatPick) >= 0 ? coatPick : '', b, '');
          });
          panel.start();
          // The litter is picked already, so typing starts at the name.
          if (panel.lit()) $('#p-name', d).focus({ preventScroll: true });
        }
        if (x && d.contains(document.activeElement)) $('#p-name', d).focus({ preventScroll: true });
        if (canEdit && (!x || lit)) wireParentAdds(d, form, function () {
          var l = x ? lit : panel.lit(), b = x ? br : panel.breed();
          return { litter: (l ? 'the ' : 'the new ') + (b ? b.name + ' ' : '') + 'litter' + (l && l.born_on ? ' born ' + day(l.born_on) : ''),
            back: String($('#p-name', d).value || '').trim() || 'the puppy', breed: b };
        });
        $$('[data-av]', d).forEach(function (b) {
          b.addEventListener('click', function () {
            $$('[data-av]', d).forEach(function (o) { o.classList.remove('on'); o.setAttribute('aria-pressed', 'false'); });
            b.classList.add('on'); b.setAttribute('aria-pressed', 'true');
            $('[name=availability]', form).value = b.dataset.av;
            $('#st-hint', d).textContent = stHint(b.dataset.av);
          });
        });
        var incN = $('#inc-n', d);
        function countInc() { incN.textContent = plural($$('[name=inc]:checked', form).length, 'chosen', 'chosen'); }
        form.addEventListener('change', function (e) { if (e.target.name === 'inc') countInc(); });
        countInc();
        form.addEventListener('submit', function (e) {
          e.preventDefault();
          var body = formData(form);
          body.includes = $$('[name=inc]:checked', form).map(function (c) { return c.value; })
            .concat(String(body.includes || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean));
          delete body.inc;
          ['litter_id', 'breed_id', 'born_on', 'ready_on', 'mom_id', 'dad_id'].forEach(function (k) { delete body[k]; });
          if (form.saving) return;
          if (panel) {
            if (panel.mode() === 'old' && !panel.lit()) { showError(form, new Error('Choose which litter this puppy is in, or press New litter.')); $('#p-lit', d).focus(); return; }
            var same = panel.same(), sameKey = same.length ? same[0].breed_id + same[0].born_on : '';
            if (form.anotherLitter === sameKey) same = [];
            if (same.length) {
              pcChoose('You already have a ' + same[0].breed_name + ' litter born ' + day(same[0].born_on) + (same.length === 1 ? ', with ' + plural(pupCount(same[0]), 'puppy', 'puppies') : '') + '. Is this puppy in it?',
                [['old', 'Use that litter'], ['new', 'Make a new litter']], { no: 'Go back' }).then(function (v) {
                if (v === 'old') { panel.use(same.length === 1 ? same[0] : null); toast(same.length === 1 ? 'That litter is picked. Check it, then press Add puppy.' : 'Choose which of your litters it is, then press Add puppy.'); }
                if (v === 'new') { form.anotherLitter = sameKey; form.requestSubmit($('button[type=submit][form=puppy]', d)); }
              });
              return;
            }
            var lb = panel.body();
            var wrong = lb.new_litter ? datesWrong(lb.new_litter.born_on, lb.new_litter.ready_on) : '';
            if (wrong) { showError(form, new Error(wrong)); $('#p-ready', d).focus(); return; }
            Object.keys(lb).forEach(function (k) { body[k] = lb[k]; });
            // One key for as long as this form is open, so a repeated save is recognized (createPuppy in worker.js).
            body.request_id = form.requestKey = form.requestKey || requestKey();
          } else if (lit) {
            var mom = $('#l-mom_id', d), dad = $('#l-dad_id', d);
            if (mom.value !== mom.dataset.was || dad.value !== dad.dataset.was) body.parents = { mom_id: mom.value, dad_id: dad.value, version: lit.version };
          }
          form.saving = true;
          (x ? api('PUT', '/api/puppies/' + x.id, body) : api('POST', '/api/puppies', body))
            .then(function (r) {
              form.dataset.saved = '1';
              return attachHeld(form, '/api/puppies/' + (x ? x.id : r.id) + '/documents').then(function (n) {
                var files = form.queued || [];
                toast((x ? 'Puppy saved' : r.repeated ? 'This puppy was already saved. Check the details' : files.length || n ? 'Puppy added' : 'Puppy added. Now add photos.') + (n ? ', with the document kept as private' : ''));
                // Alex, 2026-12-11, from Hope. A saved puppy goes back to where it was opened from. A new
                // one stays open as the saved puppy, so its photos can go on next.
                if (x) { litters(); return drawerBack(); }
                return loadListings().then(function () { puppyDrawer(findPuppy(r.id), null, null, files); litters(); });
              });
            })
            .catch(function (err) { form.saving = false; showError(form, err); });
        });
        if (!x && canEdit) saveFirstUploads(d, form, function () { return panel.more(); });
        if (canEdit) wirePrefill(d, form, 'puppy', prefillOpts);
        var ar = $('#archive-puppy', d);
        if (ar) ar.addEventListener('click', function () {
          if (!pcConfirm(ar, 'Remove ' + x.name + ' from your listings?', { yes: 'Remove', danger: true })) return;
          api('POST', '/api/puppies/' + x.id + '/archive', {}).then(function () { drawerBack(); toast('Puppy removed'); litters(); }).catch(function (err) { showError(form, err); });
        });
        if (x) {
          wireSigning(d, x, canEdit); wirePhotos(d, x, canEdit); wireVideos(d, x, canEdit);
          wireDocs(d, canEdit, '/api/puppies/' + x.id + '/documents', function () { return loadListings().then(function () { if (isOpen('#puppy', x.id)) puppyDrawer(findPuppy(x.id)); litters(); }); },
            function (files) { return fillFrom(d, form, 'puppy', { litter: x.litter_id }, files, false); });
          if (carry) carryUpload(d, carry);
          // Back from Add a mom or Add a dad: an upload may have finished meanwhile, so draw what is new.
          d.onReturn = function () {
            var fresh = findPuppy(x.id);
            if (fresh && (JSON.stringify(fresh) !== JSON.stringify(x) || $('.video[data-status=processing], .video[data-status=uploading]', d))) puppyDrawer(fresh);
          };
        }
        restoreEdits(d, form, kept);
        countInc();
        var pn = $('[data-pay-next]', d); if (pn) pn.addEventListener('click', closeDrawer);
        var mv = $('#move-litter', d);
        if (mv) mv.addEventListener('submit', function (e) {
          e.preventDefault();
          var v = $('#move-to', mv).value;
          if (!v) return;
          var body = v === 'new' ? { new_litter: true } : { litter_id: v };
          api('POST', '/api/puppies/' + x.id + '/move', body).then(function () {
            toast(v === 'new' ? x.name + ' has a litter of their own. Pick the mom and dad on it.' : x.name + ' moved');
            return loadListings().then(function () { puppyDrawer(findPuppy(x.id)); litters(); });
          }).catch(function (err) { showError(mv, err); });
        });
        // Workplan A21. The prompts follow the form as the breeder types.
        // Alex, 2026-12-06. A listing with nothing missing says so in the header, and the list of
        // what would make it stronger shows under the form only while something is missing.
        var qbox = $('#quality', d), qpill = $('#q-pill', d);
        function requality() {
          if (panel) lit = panel.now();
          else if (lit && canEdit) lit = Object.assign({}, lit, { mom_id: $('#l-mom_id', d).value, dad_id: $('#l-dad_id', d).value });
          if (qbox) qbox.innerHTML = gapsBox(x, lit, form);
          if (qpill) qpill.hidden = !!qualityGaps(x, lit, form).length;
        }
        if (qbox) { form.addEventListener('input', requality); form.addEventListener('change', requality); requality(); }
        // The right-hand fields sit outside the form's box, so their typing is passed on to it.
        $$('.pf-ext', d).forEach(function (p) {
          ['input', 'change'].forEach(function (t) { p.addEventListener(t, function () { form.dispatchEvent(new Event(t)); }); });
        });
      }, { head: head, foot: foot, cls: 'rec pe', from: from });
  }
  function gapsBox(x, litter, form) { return qualityGaps(x, litter, form).length ? qualityBox(x, litter, form) : ''; }

  /* Workplan A3. Registration, markings, health and the breeder's deposit link, all optional,
     folded away so the form stays short on a phone. It opens by itself when anything is filled. */
  function detailFields(x, dis) {
    var regs = (state.listings && state.listings.registries) || [];
    var cur = x ? x.registry : '';
    if (cur && regs.indexOf(cur) < 0) regs = regs.concat([cur]);
    function area(id, name, label, hint) {
      return '<div class="field"><label for="' + id + '">' + label + '</label><textarea id="' + id + '" name="' + name + '" style="min-height:70px"' + dis + '>' + esc(x ? x[name] : '') + '</textarea>' + (hint ? '<div class="hint">' + hint + '</div>' : '') + '</div>';
    }
    // Alex, 2026-12-06, from the approved editor. One folded panel, closed until opened, with what
    // is inside named on its band. Filling from a document opens it when it fills a field in it.
    var name = x ? x.name : 'This puppy';
    return '<details class="pn mr"><summary class="pn-hd"><h3>More details</h3><span class="hint mr-what">Registration, markings, health notes</span>' + PN_SP + '<span class="mr-tg" aria-hidden="true"></span></summary><div class="pn-bd">' +
      '<div class="pe-row pe-r2"><div class="field"><label for="p-reg">Registration</label><select id="p-reg" name="registry"' + dis + '><option value="">Not registered or not set</option>' +
        regs.map(function (r) { return '<option' + (r === cur ? ' selected' : '') + '>' + esc(r) + '</option>'; }).join('') + '</select></div>' +
      '<div class="field"><label for="p-mark">Markings</label><input id="p-mark" name="markings" type="text" placeholder="White blaze on chest" value="' + esc(x ? x.markings : '') + '"' + dis + '></div></div>' +
      area('p-health', 'health_notes', 'Health notes', '') +
      '<div class="pe-row pe-r2">' + area('p-vacc', 'vaccinations', 'Vaccinations', '') + area('p-worm', 'deworming', 'Deworming', '') + '</div>' +
      area('p-disc', 'disclosures', 'Disclosures', 'Anything a family should know before they decide.') +
      '</div></details>';
  }
  /* Alex, 2026-12-19, from Mary. The link to the puppy's page on the breeder's own site was folded
     away in More details, and breeders who take applications on their own site missed it. It has
     its own panel under the puppy's details, and the listing prompts for it when the kennel has a
     website. */
  function linkFields(x, dis) {
    var name = x ? x.name : 'this puppy';
    return pn('On your website',
      '<div class="field"><label for="p-url">Link to ' + esc(name) + '\'s page on your website</label><input id="p-url" name="breeder_url" type="url" placeholder="https://" value="' + esc(x ? x.breeder_url : '') + '"' + dis + '>' +
      '<div class="hint">Families press See ' + esc(name) + ' on the breeder\'s website to go here, so add it if families apply for a puppy or ask about it on your own site.</div></div>' +
      '<div class="field"><label for="p-depurl">Your deposit page</label><input id="p-depurl" name="deposit_url" type="url" placeholder="Only if you don\'t take deposits here" value="' + esc(x ? x.deposit_url : '') + '"' + dis + '></div>');
  }

  function videoSection(x, canEdit) {
    var V = (state.listings && state.listings.videos) || {};
    if (!V.on && !x.videos.length) return '';
    var live = x.videos.filter(function (v) { return v.status !== 'error'; });
    var mins = Math.round((V.max_seconds || 120) / 6) / 10;
    var can = canEdit && V.on && live.length < V.max;
    var limits = 'Up to ' + plural(V.max || 0, 'video') + ', ' + plural(mins, 'minute') + ' and 200 MB each.';
    // Alex, 2026-12-06, from the approved editor. Add a video sits on the panel's band.
    return pn('Video',
      (x.videos.length ? '<div class="videos vgrid" id="videos">' + x.videos.map(function (v) {
        var body = v.status === 'ready' && v.iframe
          ? '<div style="position:relative;padding-top:56.25%"><iframe src="' + esc(v.iframe) + '" title="Video of ' + esc(x.name) + '" loading="lazy" style="position:absolute;inset:0;width:100%;height:100%;border:0" allow="encrypted-media; picture-in-picture" allowfullscreen></iframe></div>'
          : '<p class="small vid-wait">' + (v.status === 'error' ? 'This video could not be processed. Remove it and try again.' : 'Processing. It shows here, and on the site, when it is ready.') + '</p>';
        return '<div class="video" data-id="' + esc(v.id) + '" data-status="' + esc(v.status) + '">' + body +
          (canEdit ? '<button type="button" class="lk lk-x" data-remove-video>Remove video</button>' : '') + '</div>';
      }).join('') + '</div>' + (can ? '<p class="hint" style="margin:0">' + esc(limits) + '</p>' : '')
        : '<p class="hint" style="margin:0">None yet. ' + esc(limits) + '</p>') +
      (can ? '<input id="vid-input" type="file" accept="video/*" hidden><p class="small" id="vid-progress" hidden></p><p class="error" id="vid-error" hidden></p>' : ''),
      (x.videos.length ? pnCount(x.videos.length) : '') + PN_SP +
        (can ? '<label for="vid-input" class="btn btn-sm">Add a video</label>' : x.videos.length && V.max ? '<span class="hint">' + live.length + ' of ' + V.max + ' used</span>' : ''),
      'vid-sec');
  }

  function wireVideos(d, x, canEdit) {
    var V = (state.listings && state.listings.videos) || {};
    function reopen() { return loadListings().then(function () { if (isOpen('#puppy', x.id)) puppyDrawer(findPuppy(x.id)); }); }
    // Stream takes a little while after the upload. Each video still processing is checked
    // every few seconds while the drawer is open, and the drawer redraws when one is ready.
    var waiting = $$('.video[data-status=processing], .video[data-status=uploading]', d).map(function (el) { return el.dataset.id; });
    if (waiting.length) {
      var tries = 0;
      var poll = setInterval(function () {
        if (!document.body.contains(d) || !$('#videos', d) || ++tries > 60) return clearInterval(poll);
        Promise.all(waiting.map(function (id) { return api('POST', '/api/videos/' + id + '/check', {}); })).then(function (rs) {
          if (rs.some(function (r) { return r.status === 'ready' || r.status === 'error'; })) { clearInterval(poll); reopen(); }
        }).catch(function () { clearInterval(poll); });
      }, 5000);
    }
    if (!canEdit) return;
    $$('[data-remove-video]', d).forEach(function (b) {
      b.addEventListener('click', function () {
        if (!pcConfirm(b, 'Remove this video?', { yes: 'Remove', danger: true })) return;
        b.disabled = true;
        api('DELETE', '/api/videos/' + b.closest('.video').dataset.id).then(function () { toast('Video removed'); reopen(); })
          .catch(function (err) { b.disabled = false; toast(err.message); });
      });
    });
    var input = $('#vid-input', d);
    if (!input) return;
    var prog = $('#vid-progress', d), errBox = $('#vid-error', d);
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      if (!file) return;
      errBox.hidden = true;
      if (file.size > V.max_bytes) { errBox.hidden = false; errBox.textContent = 'That video is larger than 200 MB. A shorter clip, or one saved at a lower quality, will fit.'; return; }
      var started = null, fb = fileBusy(input, 'Uploading video…');
      api('POST', '/api/puppies/' + x.id + '/videos', {}).then(function (r) {
        started = r.id;
        return new Promise(function (ok, fail) {
          var fd = new FormData(); fd.append('file', file);
          var xhr = new XMLHttpRequest();
          xhr.open('POST', r.upload_url);
          xhr.upload.onprogress = function (e) { if (e.lengthComputable) { prog.hidden = false; prog.textContent = 'Uploading ' + Math.round(e.loaded / e.total * 100) + '%'; } };
          xhr.onload = function () { if (xhr.status < 300) ok(r); else fail(new Error(xhr.status === 413 ? 'That video is too large.' : 'The upload did not finish. Try again.')); };
          xhr.onerror = function () { fail(new Error('The upload did not finish. Check the connection and try again.')); };
          xhr.send(fd);
        });
      }).then(function (r) {
        prog.textContent = 'Uploaded. Processing the video.';
        return api('POST', '/api/videos/' + r.id + '/check', {});
      }).then(function () { fb.done(); toast('Video added'); reopen(); })
        .catch(function (err) {
          fb.done();
          prog.hidden = true; errBox.hidden = false; errBox.textContent = err.message;
          // An upload that never finished is taken back off the puppy, so it does not hold a place.
          if (started) api('DELETE', '/api/videos/' + started).catch(function () {});
        });
    });
  }

  // Amber's photo standard (2026-10-19, workplan A14), word for word in the listing terms draft too.
  var PHOTO_STANDARD = 'Photos must be high quality, not blurry, and show the puppy clearly with no signs of illness or distress. A listing that falls short can be taken offline by Puppy Connection until proper photos are uploaded.';
  /* Alex, 2026-12-06, from the approved editor. The 8 newest photos show, with Show all under them.
     Each photo has one menu for making it the cover, setting the face, moving it and removing it,
     and photos still drag into order. The photo rules open from the band, and Select shows a tick
     box on each photo for removing several at once. */
  var PHOTO_CAP = 8, photoAll = {};
  function photoSection(x, canEdit) {
    var n = x.photos.length, all = !!photoAll[x.id || ''];
    var op = state.me && state.me.operator;
    var tiles = x.photos.map(function (ph, i) {
      var flag = ph.quality === 'sent_back' ? '<span class="pill pill-alert cover" title="' + esc((ph.messages || []).join(' ')) + '">Sent back</span>'
        : ph.quality === 'review' ? '<span class="pill pill-warn cover">Being looked at</span>' : ph.quality === 'pending' ? '<span class="pill pill-warn cover">Checking</span>' : '';
      var needFace = i === 0 && ph.focus_x == null;
      var items = (i > 0 ? '<button type="button" role="menuitem" data-cover>Make cover</button>' : '') +
        '<button type="button" role="menuitem" data-face' + (needFace ? ' class="face-needed"' : '') + '>Set the face</button>' +
        (i > 0 ? '<button type="button" role="menuitem" data-move="-1">Move earlier</button>' : '') +
        (i < n - 1 ? '<button type="button" role="menuitem" data-move="1">Move later</button>' : '') +
        // Alex, 2026-11-27. Staff acting for the breeder can put a held photo on the listing.
        (op && /^(sent_back|review|pending)$/.test(ph.quality || '') ? '<button type="button" role="menuitem" data-use>Use anyway</button>' : '') +
        '<button type="button" role="menuitem" class="x" data-remove>Remove</button>';
      return '<div class="photo' + (i >= PHOTO_CAP ? ' ph-x' : '') + '" data-id="' + esc(ph.id) + '"' + (canEdit ? ' draggable="true"' : '') + (ph.quality === 'sent_back' ? ' style="outline:2px solid #b42318"' : '') + '>' +
        (flag || (i === 0 ? '<span class="pill pill-gold cover">Cover</span>' : '')) +
        '<img src="' + esc(cardUrl(ph.url)) + '" alt="Photo ' + (i + 1) + ' of ' + esc(x.name) + '">' + '<span class="ph-pos" aria-hidden="true">' + (i + 1) + '</span>' +
        (canEdit ? '<label class="photo-pick" title="Select to remove"><input type="checkbox" data-pick aria-label="Select photo ' + (i + 1) + ' to remove"></label>' +
          dotsMenu('Photo ' + (i + 1) + ' options', items, needFace ? 'face-needed' : '') : '') + '</div>';
    }).join('');
    var right = (n ? pnCount(n) : '') + PN_SP +
      '<button type="button" class="lk" data-rules aria-expanded="false" aria-controls="ph-rules">Photo rules</button>' +
      (canEdit && n > 1 ? '<button type="button" class="lk" data-select aria-pressed="false">Select</button>' : '') +
      (canEdit ? '<label for="ph-input" class="btn btn-sm">Add photos</label>' : '');
    var body = (x.operator_hold && x.hold_kind === 'photos' ? '<p class="error">Taken off the site until new photos are uploaded.' + (x.hold_reason ? ' ' + esc(x.hold_reason) : '') + ' A new photo that passes the photo check brings it back.</p>' : '') +
      '<div class="ph-rules" id="ph-rules" hidden><p class="photo-standard"><b>Photo standard.</b> ' + esc(PHOTO_STANDARD) + '</p>' +
        '<p class="hint">A new photo at least every four weeks keeps the listing on the site. New photos go first, and the first photo is the cover. Set the face on a photo so the cards on the site keep it in view.</p>' +
        '<p class="hint">JPEG, PNG or WebP, at least 1,000 pixels across and up to 15 MB each. Each photo is checked that the puppy can be seen clearly.</p></div>' +
      (canEdit ? '<input id="ph-input" type="file" accept="image/*" multiple hidden><p class="error" id="ph-error" hidden></p>' : '') +
      (canEdit && n > 1 ? '<div class="photo-batch" hidden><button type="button" class="btn btn-sm btn-quiet" data-pick-all>Select all</button>' +
        '<button type="button" class="btn btn-sm btn-danger" data-remove-picked disabled>Remove selected</button></div>' : '') +
      (n ? '<div class="photos" id="photos">' + tiles + '</div>' : '<p class="hint" style="margin:0">No photos yet. At least ' + GOOD_PHOTOS + ' clear photos from different angles show families the puppy well.</p>') +
      (n > PHOTO_CAP ? '<button type="button" class="lk ph-more" data-ph-all data-n="' + n + '">' + (all ? 'Show fewer' : 'Show all ' + n) + '</button>' : '') +
      (x.photos.some(function (ph) { return ph.quality === 'sent_back'; }) ? '<p class="error" style="white-space:pre-line">' + x.photos.filter(function (ph) { return ph.quality === 'sent_back'; }).map(function (ph) {
        return 'A photo marked Sent back needs replacing. ' + (ph.messages || []).join(' ') + ' It is not shown on the site.'; }).join('\n') +
        (op ? '\nAs Puppy Connection staff, you can choose Use anyway from a photo\'s menu to put it on the listing.' : '') + '</p>' : '');
    return pn('Photos', body, right, 'ph-sec' + (all ? ' ph-all' : '') + '" data-pid="' + esc(x.id || ''), 'photo-step');
  }

  /* A phone photo can be 4 to 12 MB and 4000 px wide, and the site never shows one wider than
     1200 px. Each photo is redrawn here before upload, once at FULL_EDGE for the puppy page
     and once at CARD_EDGE for cards and thumbnails, as WebP where the browser can write it and
     JPEG where it cannot. Redrawing also drops the camera metadata, which the server strips
     again anyway. A file the browser cannot decode goes up as it is. */
  var FULL_EDGE = 1600, CARD_EDGE = 640;
  function cardUrl(u) { return /^\/media\/[\w-]+$/.test(u || '') ? u + '/card' : u; }
  function decode(file) {
    if (window.createImageBitmap) return createImageBitmap(file, { imageOrientation: 'from-image' });
    return new Promise(function (ok, fail) {
      var im = new Image(), u = URL.createObjectURL(file);
      im.onload = function () { URL.revokeObjectURL(u); ok(im); };
      im.onerror = function () { URL.revokeObjectURL(u); fail(new Error('decode')); };
      im.src = u;
    });
  }
  function draw(src, edge) {
    var w = src.width, h = src.height, k = Math.min(1, edge / Math.max(w, h));
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w * k)); c.height = Math.max(1, Math.round(h * k));
    var g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(src, 0, 0, c.width, c.height);
    return new Promise(function (ok) {
      c.toBlob(function (b) {
        if (b && b.type === 'image/webp') return ok(b);
        c.toBlob(function (j) { ok(j); }, 'image/jpeg', 0.85);
      }, 'image/webp', 0.82);
    });
  }
  /* Workplan A9. The browser's size floor and dark check, shared with the admin in photoscreen.js
     (Alex, 2026-11-10), so a mom or dad photo staff add meets the same rules. */
  function screen(file, what) {
    var p = window.pcScreenPhoto(file, what);
    // Alex, 2026-11-27. Staff acting for a breeder can keep a photo the size floor refuses.
    if (!(state.me && state.me.operator)) return p;
    return p.catch(function (e) {
      if (e.message === 'skip') throw e;
      return pcAsk(e.message + ' Use it anyway?', { yes: 'Use anyway' }).then(function (ok) { if (!ok) throw new Error('skip'); });
    });
  }
  function shrink(file) {
    return decode(file).then(function (src) {
      return draw(src, FULL_EDGE).then(function (full) {
        return draw(src, CARD_EDGE).then(function (card) {
          if (src.close) src.close();
          // Keep the original when redrawing would not make it smaller, such as a small PNG.
          return { full: full && full.size < file.size ? full : file, card: card };
        });
      });
    }).catch(function () { return { full: file, card: null }; });
  }
  function uploadOne(puppyId, file, checking) {
    return screen(file).then(function () { return shrink(file); }).then(function (s) {
      return api('POST', '/api/puppies/' + puppyId + '/photos', undefined, s.full).catch(function (e) { throw e.asked ? new Error('skip') : e; }).then(function (r) {
        // A missing card copy only means cards load the full photo, so its failure is not shown.
        return (s.card ? api('POST', '/api/photos/' + r.id + '/card', undefined, s.card).catch(function () {}) : Promise.resolve())
          // Workplan A9. The quality check. If it cannot run now, the photo is checked within 15 minutes.
          .then(function () { if (checking) checking(); return api('POST', '/api/photos/' + r.id + '/check', {}).catch(function () { return { quality: 'pending' }; }); })
          .then(function (c) { c.name = file.name; c.id = r.id; return c; });
      });
    });
  }
  /* What the check said about each photo in a batch, as one message. */
  function checkSummary(results) {
    var staff = state.me && state.me.operator;
    var back = results.filter(function (c) { return c && c.quality === 'sent_back'; });
    var held = results.filter(function (c) { return c && c.quality === 'review'; });
    var out = [];
    back.forEach(function (c) { out.push(c.name + ' needs another photo. ' + (c.messages || []).join(' ') + (staff ? ' Press Use anyway on it to keep it, or remove it and upload a clearer one.' : ' Remove it and upload a clearer one.')); });
    if (held.length) out.push(plural(held.length, 'photo') + ' will show once Puppy Connection has looked at ' + (held.length === 1 ? 'it' : 'them') + '.');
    return out.join('\n');
  }

  function wirePhotos(d, x, canEdit) {
    if (!canEdit) return;
    var input = $('#ph-input', d);
    var errBox = $('#ph-error', d);
    function reopen() { return loadListings().then(function () { if (isOpen('#puppy', x.id)) puppyDrawer(findPuppy(x.id)); litters(); }); }
    input.addEventListener('change', function () {
      var files = Array.prototype.slice.call(input.files || []);
      if (!files.length) return;
      errBox.hidden = true;
      var chain = Promise.resolve(), results = [], problems = [];
      var many = files.length > 1, fb = fileBusy(input, many ? 'Uploading photo 1 of ' + files.length + '…' : 'Uploading photo…');
      // New photos go to the top (Alex, 2026-10-31), so the batch goes up last file first and keeps the order chosen.
      files.slice().reverse().forEach(function (file, i) {
        chain = chain.then(function () {
          fb.set(many ? 'Uploading photo ' + (i + 1) + ' of ' + files.length + '…' : 'Uploading photo…');
          return uploadOne(x.id, file, function () { fb.set(many ? 'Checking photo ' + (i + 1) + ' of ' + files.length + '…' : 'Checking photo…'); })
            .then(function (c) { results.push(c); }, function (e) { if (e.message !== 'skip') problems.push(e.message); });
        });
      });
      chain = chain.then(function (v) { fb.done(); return v; }, function (e) { fb.done(); throw e; });
      chain.then(function () {
        var ok = results.filter(function (c) { return c.quality !== 'sent_back' && c.quality !== 'review'; }).length;
        if (ok) toast(ok === 1 ? 'Photo added' : ok + ' photos added');
        var msg = problems.concat(checkSummary(results) ? [checkSummary(results)] : []).join('\n');
        // Tap the face (Alex, 2026-11-04). New photos go first, in the order chosen, so the batch is
        // read back to front. Alex, 2026-12-11, from Hope: the face is set on each new photo in turn.
        var fresh = results.filter(function (c) { return c.quality !== 'sent_back'; }).map(function (c) { return c.id; }).reverse();
        return reopen().then(function () {
          if (msg) { var box = $('#ph-error'); if (box) { box.hidden = false; box.style.whiteSpace = 'pre-line'; box.textContent = msg; } }
          if (fresh.length) faceRun(fresh);
        });
      }).catch(function (err) { errBox.hidden = false; errBox.textContent = err.message; reopen(); });
    });
    $$('[data-use]', d).forEach(function (b) {
      b.addEventListener('click', function () {
        b.disabled = true;
        api('POST', '/api/photos/' + b.closest('.photo').dataset.id + '/use', {}).then(function () { toast('Photo added to the listing'); reopen(); })
          .catch(function (err) { b.disabled = false; errBox.hidden = false; errBox.textContent = err.message; });
      });
    });
    $$('[data-remove]', d).forEach(function (b) {
      b.addEventListener('click', function () {
        var id = b.closest('.photo').dataset.id;
        api('DELETE', '/api/photos/' + id).then(function () { toast('Photo removed'); reopen(); }).catch(function (err) { errBox.hidden = false; errBox.textContent = err.message; });
      });
    });
    // Alex, 2026-11-01. Tick several photos and remove them in one go, one request each, then redraw once.
    var picks = $$('[data-pick]', d), pickBtn = $('[data-remove-picked]', d), pickAll = $('[data-pick-all]', d);
    function picked() { return picks.filter(function (c) { return c.checked; }); }
    function syncPicks() {
      if (!pickBtn) return;
      var n = picked().length;
      pickBtn.disabled = !n;
      pickBtn.textContent = n ? 'Remove ' + plural(n, 'photo', 'photos') : 'Remove selected';
      if (pickAll) pickAll.textContent = n === picks.length ? 'Clear selection' : 'Select all';
    }
    picks.forEach(function (c) { c.addEventListener('change', syncPicks); });
    if (pickAll) pickAll.addEventListener('click', function () { var all = picked().length !== picks.length; picks.forEach(function (c) { c.checked = all; }); syncPicks(); });
    if (pickBtn) pickBtn.addEventListener('click', function () {
      var ids = picked().map(function (c) { return c.closest('.photo').dataset.id; });
      if (!ids.length || !pcConfirm(pickBtn, 'Remove ' + plural(ids.length, 'photo', 'photos') + ' from ' + x.name + '?', { yes: 'Remove', danger: true })) return;
      pickBtn.disabled = true;
      var done = 0, chain = Promise.resolve();
      ids.forEach(function (id) { chain = chain.then(function () { return api('DELETE', '/api/photos/' + id).then(function () { done += 1; }); }); });
      chain.then(function () { toast(plural(done, 'photo', 'photos') + ' removed'); reopen(); })
        .catch(function (err) { errBox.hidden = false; errBox.textContent = (done ? plural(done, 'photo', 'photos') + ' removed, then: ' : '') + err.message; reopen(); });
    });
    // Alex, 2026-10-31. Move one step, straight to a position, or to the cover, in one save.
    function moveTo(id, j) {
      var ids = x.photos.map(function (p) { return p.id; });
      var i = ids.indexOf(id);
      if (i < 0 || j < 0 || j >= ids.length || i === j) return;
      ids.splice(j, 0, ids.splice(i, 1)[0]);
      api('PUT', '/api/puppies/' + x.id + '/photo-order', { ids: ids }).then(function () { if (j === 0) toast('Cover photo set'); return reopen(); })
        .then(function () { if (j === 0) pickFace(id, true); })
        .catch(function (err) { errBox.hidden = false; errBox.textContent = err.message; });
    }
    $$('[data-move]', d).forEach(function (b) {
      b.addEventListener('click', function () { var id = b.closest('.photo').dataset.id; moveTo(id, x.photos.map(function (p) { return p.id; }).indexOf(id) + Number(b.dataset.move)); });
    });
    /* Tap the face (Alex, 2026-11-04). Opens on a new cover by itself, and from Face on any photo. */
    function pickFace(id, asCover) {
      var ph = findPuppy(x.id).photos.filter(function (p) { return p.id === id; })[0];
      if (!ph || !window.pcFacePick) return;
      pcFacePick({ src: cardUrl(ph.url), name: x.name, fx: ph.focus_x, fy: ph.focus_y }).then(function (r) {
        if (!r) return;
        return api('PUT', '/api/photos/' + id + '/focus', r).then(function () { toast(asCover ? 'Cover framed' : 'Face saved'); return reopen(); });
      }).catch(function (err) { var box = $('#ph-error'); if (box) { box.hidden = false; box.textContent = err.message; } });
    }
    /* Alex, 2026-12-11, from Hope. After a batch of new photos, Tap the face opens on each one in turn,
       saving each face as it goes. One new photo is the single picker as before. */
    function faceRun(ids) {
      if (ids.length === 1) return pickFace(ids[0], findPuppy(x.id).photos[0] && findPuppy(x.id).photos[0].id === ids[0]);
      var set = 0;
      function finish() {
        toast(set === ids.length ? 'Faces set on all ' + ids.length + ' new photos' : 'Faces set on ' + set + ' of ' + ids.length + ' new photos. Set the rest from each photo\'s menu.');
        return reopen().then(function () { var sec = $('#photo-step'); if (sec) sec.scrollIntoView({ block: 'start' }); });
      }
      function step(i) {
        if (i >= ids.length) return finish();
        var ph = findPuppy(x.id).photos.filter(function (p) { return p.id === ids[i]; })[0];
        if (!ph || !window.pcFacePick) return step(i + 1);
        return pcFacePick({ src: cardUrl(ph.url), name: x.name, fx: ph.focus_x, fy: ph.focus_y, step: { n: i + 1, of: ids.length } }).then(function (r) {
          if (!r || r.stop) return finish();
          if (r.skip) return step(i + 1);
          return api('PUT', '/api/photos/' + ids[i] + '/focus', r).then(function () { set += 1; return step(i + 1); });
        });
      }
      return step(0).catch(function (err) { reopen().then(function () { var box = $('#ph-error'); if (box) { box.hidden = false; box.textContent = err.message; } }); });
    }
    $$('[data-face]', d).forEach(function (b) {
      b.addEventListener('click', function () { var id = b.closest('.photo').dataset.id; pickFace(id, x.photos[0] && x.photos[0].id === id); });
    });
    $$('[data-cover]', d).forEach(function (b) {
      b.addEventListener('click', function () { moveTo(b.closest('.photo').dataset.id, 0); });
    });
    $$('[data-pos]', d).forEach(function (sel) {
      sel.addEventListener('change', function () { moveTo(sel.closest('.photo').dataset.id, Number(sel.value)); });
    });
    // Alex, 2026-10-31. Drag a photo onto another to take its place. On a phone the position menu does the same.
    var dragId = null;
    $$('#photos .photo[draggable]', d).forEach(function (tile) {
      tile.addEventListener('dragstart', function (e) { dragId = tile.dataset.id; tile.classList.add('dragging'); e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', dragId); });
      tile.addEventListener('dragend', function () { tile.classList.remove('dragging'); $$('#photos .drag-over', d).forEach(function (t) { t.classList.remove('drag-over'); }); });
      tile.addEventListener('dragover', function (e) { if (!dragId || dragId === tile.dataset.id) return; e.preventDefault(); tile.classList.add('drag-over'); });
      tile.addEventListener('dragleave', function () { tile.classList.remove('drag-over'); });
      tile.addEventListener('drop', function (e) {
        e.preventDefault(); tile.classList.remove('drag-over');
        var from = dragId; dragId = null;
        if (from && from !== tile.dataset.id) moveTo(from, x.photos.map(function (p) { return p.id; }).indexOf(tile.dataset.id));
      });
    });
  }

  // ------------------------------------------------------------ moms and dads (workplan A19)
  /* Each mom and dad is saved once and picked on a litter. Health tests come from the breed's
     published list (lib/healthtests.js), with an Other box for anything else. */
  function loadParents() {
    return api('GET', '/api/parents').then(function (P) { state.parents = P; return P; });
  }
  function findParent(id) { return ((state.parents && state.parents.parents) || []).filter(function (p) { return p.id === id; })[0]; }
  function catalogFor(slug) { return ((state.parents && state.parents.breeds) || []).filter(function (b) { return b.slug === slug; })[0] || null; }

  /* The Moms and dads page is redrawn after a change only while it is the page underneath. */
  function parentsBehind() { if (state.route.split('?')[0] === 'parents') parentsView(); }
  function parentsView() {
    var canEdit = drafting(state.me);
    loadParents().then(function (P) {
      var live = P.parents.filter(function (p) { return !p.archived_at; });
      var gone = P.parents.filter(function (p) { return p.archived_at; });
      var html = head('Moms and dads', 'Save each mom and dad once, with their health testing, then pick them on each litter. Families see both parents on every puppy page.',
        canEdit ? '<button class="btn btn-primary" data-new-parent="female">Add a mom</button><button class="btn btn-primary" data-new-parent="male">Add a dad</button>' : '');
      if (!canEdit) html += '<p class="notice">' + (state.me.status === 'suspended' ? 'Your account is paused, so this is read only.' : 'Moms and dads open once your account is approved.') + '</p>';
      function card(p) {
        var img = p.photo_url ? '<img class="thumb" src="' + esc(p.photo_url.replace('?', '/card?')) + '" alt="">' : '<div class="thumb-empty">No photo</div>';
        var br = catalogFor(p.breed);
        return '<div class="puppy-card"><div class="pc-top">' + img + '<div class="meta"><b>' + esc(p.name) + '</b><span class="muted small">' +
          (p.sex === 'female' ? 'Mom' : 'Dad') + (br ? ', ' + esc(br.name) : '') + (p.registry ? ', ' + esc(p.registry) : '') + '. ' +
          plural(p.test_labels.length, 'health test') + (p.health_other ? ' and other testing' : '') + ', ' + plural(p.documents.length, 'document') + '. ' +
          (p.litters ? 'On ' + plural(p.litters, 'litter') + '.' : 'Not on a litter yet.') + '</span></div>' +
          '<button class="btn btn-sm" data-edit-parent="' + esc(p.id) + '">' + (canEdit ? 'Edit' : 'View') + '</button></div>' +
          // Alex, 2026-11-12. On a phone: the photo on its face point, the name with Mom or Dad, the breed and registry, then Edit.
          mrow({ square: true, photo: p.photo_url ? { src: p.photo_url.replace('?', '/card?'), w: p.photo_width, h: p.photo_height, fx: p.focus_x, fy: p.focus_y } : null,
            name: esc(p.name), side: '<span class="pill">' + (p.sex === 'female' ? 'Mom' : 'Dad') + '</span>',
            sub: esc([br ? br.name : '', p.registry || ''].filter(Boolean).join(', ') || (p.sex === 'female' ? 'Mom' : 'Dad')),
            acts: '<button class="btn btn-sm" data-edit-parent="' + esc(p.id) + '">' + (canEdit ? 'Edit' : 'View') + '</button>' }) +
          '<p class="mrow-more">' + plural(p.test_labels.length, 'health test') + (p.health_other ? ' and other testing' : '') + ', ' + plural(p.documents.length, 'document') + '. ' +
          (p.litters ? 'On ' + plural(p.litters, 'litter') + '.' : 'Not on a litter yet.') + '</p></div>';
      }
      html += '<section class="card" aria-label="Your moms and dads">' + (live.length ? '<div class="puppy-grid">' + live.map(card).join('') + '</div>'
        : empty('No moms or dads yet', canEdit ? 'Add each mom and dad once, then choose them when you add a puppy or a litter. You can also add them from there.' : '', '')) + '</section>';
      if (gone.length) html += '<section class="card" aria-label="Removed moms and dads"><div class="card-head"><h2>Removed</h2></div><p class="muted small">These are off the litter picker. Litters that already name them still show them.</p><div class="puppy-grid">' + gone.map(card).join('') + '</div></section>';
      shell(html);
      $$('[data-new-parent]').forEach(function (b) { b.addEventListener('click', function () { parentDrawer(null, b.dataset.newParent); }); });
      $$('[data-edit-parent]').forEach(function (b) { b.addEventListener('click', function () { parentDrawer(findParent(b.dataset.editParent)); }); });
    });
  }

  function testPicks(slug, picked, dis) {
    var br = catalogFor(slug);
    var list = br ? br.tests : [];
    var have = {}; (picked || []).forEach(function (k) { have[k] = true; });
    // A test ticked under another breed stays ticked and shown, so changing the breed loses nothing.
    var shown = {}; list.forEach(function (t) { shown[t.key] = true; });
    var extra = ((state.parents && state.parents.breeds) || []).reduce(function (out, b) {
      b.tests.forEach(function (t) { if (have[t.key] && !shown[t.key] && !out.some(function (o) { return o.key === t.key; })) out.push(t); });
      return out;
    }, []);
    var note = !br ? 'Choose the breed to see its health tests.' : br.general
      ? 'There is no published list of health tests for the ' + esc(br.name) + ', so these are the common screenings. Add anything else under Other.'
      : 'From the ' + br.sources.map(function (s) { return '<a href="' + esc(s.url) + '" target="_blank" rel="noopener">' + esc(s.name) + '</a>'; }).join(' and ') + '. Tests the program requires are listed first.';
    return '<fieldset class="breed-picks test-picks" id="pa-tests"><legend>Health testing done</legend><p class="hint" style="grid-column:1/-1;margin:0 0 .3rem">' + note + '</p>' +
      list.concat(extra).map(function (t) {
        return '<label class="check"><input type="checkbox" name="test" value="' + esc(t.key) + '"' + (have[t.key] ? ' checked' : '') + dis + '><span>' + esc(t.label) + (t.required ? ' <span class="muted small">required</span>' : '') + '</span></label>';
      }).join('') + '</fieldset>';
  }

  /* back is given when the form opens over a litter or a puppy (wireParentAdds): { litter, back, breed,
     here, pick }. Saving then picks the parent there and goes back to it, with nothing else touched.
     carry is the photo and documents chosen before the first save. */
  function parentDrawer(p, sex, back, carry) {
    var P = state.parents;
    var canEdit = drafting(state.me);
    var dis = canEdit ? '' : ' disabled';
    sex = p ? p.sex : sex;
    var regs = (P.registries || []).slice();
    if (p && p.registry && regs.indexOf(p.registry) < 0) regs.push(p.registry);
    var word = sex === 'female' ? 'mom' : 'dad';
    var kept = takeEdits('#parent', p && p.id);
    /* Alex, 2026-12-07. The same layout as the puppy editor Amber approved: the dark header with
       the parent's standing, the details in panels on the left, the photo and documents on the
       right, and Save, Cancel and Remove from the litter picker in a bar pinned to the bottom.
       Fill from a document stays at the top of the form. */
    var br = catalogFor(p ? p.breed : '');
    var Word = sex === 'female' ? 'Mom' : 'Dad';
    var head = '<div class="dh-who"><span class="dh-k">' + esc([Word, br && br.name].filter(Boolean).join(' · ')) + '</span>' +
        '<h2>' + esc(p ? p.name : 'Add a ' + word) + '</h2></div>' +
      (p ? '<span class="dh-pills">' + (p.archived_at ? '<span class="pill pill-warn">Off the litter picker</span>' : '<span class="pill pill-ok">On the litter picker</span>') +
        (p.litters ? '<span class="pill">On ' + plural(p.litters, 'litter') + '</span>' : '') +
        (p.photo_url && p.focus_x == null ? '<span class="pill pill-gold">Face not set</span>' : '') + '</span>' : '') + PN_SP +
      '<button class="dh-close" type="button" data-close>Close</button>';
    var foot = canEdit ? (p && !back ? '<button class="' + (p.archived_at ? 'btn' : 'btn-x') + '" type="button" id="archive-parent">' + (p.archived_at ? 'Put back on the litter picker' : 'Remove from the litter picker') + '</button>' : '') + PN_SP +
        '<button class="btn" type="button" data-close>' + (p && back ? 'Go back' : 'Cancel') + '</button><button class="btn btn-primary" type="submit" form="parent">' + (p ? 'Save' : 'Add ' + word) + (back ? ' and go back' : '') + '</button>'
      : PN_SP + '<button class="btn" type="button" data-close>Close</button>';
    var her = sex === 'female' ? 'her' : 'him', start = p ? p.breed : back ? back.breed : '';
    openDrawer(p ? p.name : 'Add a ' + word,
      (back ? '<div class="backbar">' + (p ? '<b>' + esc(p.name) + ' is saved and picked as the ' + word + '.</b> Go back to ' + esc(back.back) + ' when you are ready.'
        : '<b>Adding a ' + word + ' for ' + esc(back.litter) + '.</b> Saving takes you back to ' + esc(back.back) + ' with ' + her + ' picked.') + '</div>' : '') +
      '<form id="parent" novalidate data-rec="' + esc(p ? p.id : '') + '">' + (p ? '<input type="hidden" name="version" value="' + esc(p.version) + '">' : '') +
      '<input type="hidden" name="sex" value="' + esc(sex) + '">' + (canEdit ? prefillBox('parent', word) : '') +
      pn('The ' + word,
        '<div class="pe-row pe-r2"><div class="field"><label for="pa-name">Name</label><input id="pa-name" name="name" type="text" value="' + esc(p ? p.name : '') + '" placeholder="Call name or registered name" required' + dis + '></div>' +
        '<div class="field"><label for="pa-breed">Breed</label><select id="pa-breed" name="breed"' + dis + '><option value="">Choose a breed</option>' +
          P.breeds.map(function (b) { return '<option value="' + esc(b.slug) + '"' + (start === b.slug ? ' selected' : '') + '>' + esc(b.name) + '</option>'; }).join('') + '</select></div></div>' +
        '<div class="pe-row pe-r2"><div class="field"><label for="pa-reg">Registration</label><select id="pa-reg" name="registry"' + dis + '><option value="">Not registered or not set</option>' +
          regs.map(function (r) { return '<option' + (p && r === p.registry ? ' selected' : '') + '>' + esc(r) + '</option>'; }).join('') + '</select></div>' +
        '<div class="field"><label for="pa-regno">Registration number</label><input id="pa-regno" name="registration" type="text" value="' + esc(p ? p.registration : '') + '"' + dis + '></div></div>') +
      pn('Health testing',
        '<div id="pa-tests-slot">' + testPicks(start, p ? p.health_tests : [], dis) + '</div>' +
        '<div class="field"><label for="pa-other">Other health testing</label><textarea id="pa-other" name="health_other" style="min-height:70px"' + dis + '>' + esc(p ? p.health_other : '') + '</textarea><div class="hint">Any test not on the list, and results if you want families to see them.</div></div>',
        PN_SP + '<span class="hint" id="pa-tests-n"></span>', 'pa-health') +
      pn('Pedigree',
        '<div class="field"><label for="pa-ped">Parents and lines</label><textarea id="pa-ped" name="pedigree" style="min-height:90px"' + dis + '>' + esc(p ? p.pedigree : '') + '</textarea><div class="hint">As you would tell a family. You can also upload the pedigree under Documents.</div></div>') +
      '</form>' + (p ? SPLIT + parentPhotoSection(p, canEdit) + docSection(p.documents, canEdit, 'parent')
        : canEdit ? SPLIT + NEW_UPLOAD_NOTE + parentPhotoSection({ name: '', photo_url: null }, true) + docSection([], true, 'parent') : ''),
      function (d) {
        var form = $('#parent', d);
        var testsN = $('#pa-tests-n', d);
        function countTests() { testsN.textContent = plural($$('[name=test]:checked', form).length, 'test') + ' ticked'; }
        form.addEventListener('change', function (e) { if (e.target.name === 'test') countTests(); });
        $('#pa-breed', d).addEventListener('change', function () {
          var picked = $$('[name=test]:checked', form).map(function (c) { return c.value; });
          $('#pa-tests-slot', d).innerHTML = testPicks(this.value, picked, dis);
          countTests();
        });
        countTests();
        breedSearch($('#pa-breed', d));
        form.addEventListener('submit', function (e) {
          e.preventDefault();
          var body = formData(form);
          delete body.test;
          if (form.saving) return;
          form.saving = true;
          body.health_tests = $$('[name=test]:checked', form).map(function (c) { return c.value; });
          (p ? api('PUT', '/api/parents/' + p.id, body) : api('POST', '/api/parents', body))
            .then(function (r) {
              form.dataset.saved = '1';
              return attachHeld(form, '/api/parents/' + (p ? p.id : r.id) + '/documents').then(function (n) {
                var files = form.queued || [], id = p ? p.id : r.id, name = String(body.name).trim();
                if (back && back.here()) {
                  back.pick({ id: id, name: name });
                  if (!files.length) {
                    toast(p ? name + ' saved' : name + ' added and picked as the ' + word + (n ? ', with the document kept as private' : ''));
                    return drawerBack();
                  }
                  toast(name + ' added and picked as the ' + word);
                  return loadParents().then(function () { if (back.here()) parentDrawer(findParent(id), null, back, files); });
                }
                toast((p ? 'Saved' : files.length || n ? 'Added' : 'Added. Add a photo next.') + (n ? ', with the document kept as private' : ''));
                if (p) { parentsBehind(); return drawerBack(); }
                return loadParents().then(function () { parentsBehind(); parentDrawer(findParent(id), null, null, files); });
              });
            })
            .catch(function (err) { form.saving = false; showError(form, err); });
        });
        // Over a puppy or a litter, choosing a photo waits for the button, because saving goes back.
        if (!p && canEdit) saveFirstUploads(d, form, function () { return !!back; });
        if (canEdit) wirePrefill(d, form, 'parent', { sex: sex });
        var ar = $('#archive-parent', d);
        if (ar) ar.addEventListener('click', function () {
          api('POST', '/api/parents/' + p.id + '/archive', { archived: !p.archived_at }).then(function () { drawerBack(); toast(p.archived_at ? 'Back on the litter picker' : 'Removed from the litter picker'); parentsBehind(); })
            .catch(function (err) { showError(form, err); });
        });
        if (p) {
          wireParentPhoto(d, p, canEdit, back);
          wireDocs(d, canEdit, '/api/parents/' + p.id + '/documents', function () { return loadParents().then(function () { parentsBehind(); if (isOpen('#parent', p.id)) parentDrawer(findParent(p.id), null, back); }); });
          if (carry) carryUpload(d, carry).then(function (bad) {
            if (!back) return;
            // Every file is up, so back to the puppy. One that was not stays here, saying why.
            var there = back.here() && isOpen('#parent', p.id);
            if (!bad.length) { if (there && !back.touched) drawerBack(); return; }
            var box = there && $('#pa-photo-error');
            if (box) { box.hidden = false; box.textContent = bad.join(' '); box.scrollIntoView({ block: 'nearest' }); } else toast(p.name + ': ' + bad.join(' '));
          });
        }
        // Typing on the saved parent while its files go up keeps it open for Save and go back.
        if (p && back) form.addEventListener('input', function (e) { if (e.isTrusted) back.touched = true; });
        restoreEdits(d, form, kept);
        countTests();
        form.addEventListener('input', countTests);
      }, { head: head, foot: foot, cls: 'rec', over: !!back && !p });
  }

  /* Alex, 2026-12-07. The photo in a panel like the puppy's: Add or Replace on the band, and Set the
     face and Remove photo in the menu, which shows gold while the face is not set. */
  function parentPhotoSection(p, canEdit) {
    var needFace = p.photo_url && p.focus_x == null;
    var right = PN_SP + (canEdit ? '<label for="pa-photo" class="btn btn-sm">' + (p.photo_url ? 'Replace photo' : 'Add a photo') + '</label>' +
      (p.photo_url ? dotsMenu('Photo options', '<button type="button" role="menuitem" id="pa-face"' + (needFace ? ' class="face-needed"' : '') + '>Set the face</button>' +
        '<button type="button" role="menuitem" class="x" id="pa-photo-remove">Remove photo</button>', needFace ? 'face-needed' : '') : '') : '');
    return pn('Photo',
      (p.photo_url ? '<img class="pa-photo-img" src="' + esc(p.photo_url) + '" alt="' + esc(p.name) + '">' : '<p class="hint" style="margin:0">No photo yet. Families like to see the parents.</p>') +
      (canEdit ? '<input id="pa-photo" type="file" accept="image/*" hidden>' +
        '<p class="hint" style="margin:0">JPEG, PNG or WebP, at least 1,000 pixels across. The photo is checked that the dog can be seen clearly, as puppy photos are.' +
        (needFace ? ' Set the face so the card on the puppy page keeps it in view.' : '') + '</p>' +
        '<p class="error" id="pa-photo-error" hidden></p>' : ''),
      right, 'pa-photo-sec');
  }
  /* The parent card on a puppy page is 4:3 at every width (css/style.css .parent-card img), so Face
     previews that one shape (Alex, 2026-11-10). */
  var PARENT_CARDS = [{ label: 'Card on the puppy page', ratio: 4 / 3 }];
  function wireParentPhoto(d, p, canEdit, back) {
    if (!canEdit) return;
    function reopen() { return loadParents().then(function () { parentsBehind(); if (isOpen('#parent', p.id)) parentDrawer(findParent(p.id), null, back); }); }
    var input = $('#pa-photo', d), errBox = $('#pa-photo-error', d);
    /* Tap the face. Opens by itself after a new photo, and from Face. */
    function pickFace(fresh) {
      var q = findParent(p.id);
      if (!q || !q.photo_url || !window.pcFacePick) return;
      // Gone back to the puppy while the photo went up, so the face can be set later from Moms and dads.
      if (back && !(back.here() && isOpen('#parent', p.id))) return;
      return pcFacePick({ src: q.photo_url, name: q.name, what: 'dog', fx: q.focus_x, fy: q.focus_y, cards: PARENT_CARDS }).then(function (r) {
        if (!r) return;
        return api('PUT', '/api/parents/' + p.id + '/photo/focus', r).then(function () { toast(fresh ? 'Photo framed' : 'Face saved'); return reopen(); });
      }).catch(function (err) { var box = $('#pa-photo-error'); if (box) { box.hidden = false; box.textContent = err.message; } });
    }
    var face = $('#pa-face', d);
    if (face) face.addEventListener('click', function () { pickFace(false); });
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      if (!file) return;
      errBox.hidden = true;
      // The same size floor as puppy photos here, and the server checks the photo before it saves it.
      var fb = fileBusy(input, 'Checking photo…');
      // Resolves with what went wrong, or nothing, for a photo carried over from a first save (carryUpload).
      input.work = screen(file, 'dog').then(function () { return shrink(file); }).then(function (s) {
        var up = function (q) { return api('POST', '/api/parents/' + p.id + '/photo' + q, undefined, s.full); };
        return up('').catch(function (err) {
          // Alex, 2026-11-27. Staff acting for the breeder are asked whether to keep it anyway.
          if (!(err.status === 422 && err.data && err.data.can_override)) throw err;
          return pcAsk(err.message + ' Use it anyway?', { yes: 'Use anyway' }).then(function (ok) { if (!ok) throw new Error('skip'); return up('?override=1'); });
        }).then(function () { return s.card ? api('POST', '/api/parents/' + p.id + '/photo/card', undefined, s.card).catch(function () {}) : null; });
      }).then(function () { fb.done(); toast('Photo added'); return reopen().then(function () { return pickFace(true); }).then(function () { return ''; }); }).catch(function (err) {
        fb.done(); input.value = '';
        if (err.message === 'skip') return 'The photo was not added. Choose another one, or go back.';
        errBox.hidden = false; errBox.textContent = err.message;
        return err.message;
      });
    });
    var rm = $('#pa-photo-remove', d);
    if (rm) rm.addEventListener('click', function () {
      api('DELETE', '/api/parents/' + p.id + '/photo').then(function () { toast('Photo removed'); reopen(); }).catch(function (err) { errBox.hidden = false; errBox.textContent = err.message; });
    });
  }

  // ------------------------------------------------------------ fill from a document
  /* Alex, 2026-11-01. A breeder uploads a health record, pedigree or registration paper and the form
     is filled from it (lib/docextract.js on the server). Only empty fields are filled unless the
     breeder ticks Replace, health tests and Comes with ticks are only ever added, and every filled
     field says "From your document, please check" until the breeder changes it or saves. Nothing
     is saved here. The file is held in the page and added as a private document when the form is
     saved, so closing the drawer without saving keeps nothing. */
  var PREFILL_NOTE = 'From your document, please check';
  function prefillBox(owner, word) {
    if (!(state.config && state.config.prefill)) return '';
    return '<div class="prefill" data-prefill><p class="prefill-title">Fill from a document</p>' +
      '<p class="hint">Upload health records, a pedigree or a registration paper, as PDFs or photos of the pages, and the empty fields below are filled from them. You can choose several at once. Check each field before you save. When you save, the documents are kept with this ' + esc(word) + ' as private documents.</p>' +
      '<div class="prefill-row"><label for="pf-file-' + owner + '" class="btn btn-sm">Choose documents</label><input id="pf-file-' + owner + '" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" multiple hidden>' +
      '<label class="check"><input type="checkbox" data-pf-replace><span>Replace what is already filled in</span></label></div>' +
      '<p class="prefill-status" data-pf-status role="status" hidden></p></div>';
  }
  function markFilled(el, box) {
    // A ticked box marks its own line and the list it sits in, which carries the one note.
    var host = box || el.closest('.field') || el.closest('label');
    if (!host) return;
    host.classList.add('prefilled');
    if (box && el.closest('label')) el.closest('label').classList.add('prefilled-check');
    if (!$('.prefill-note', host)) {
      var n = document.createElement('span'); n.className = 'prefill-note'; n.textContent = PREFILL_NOTE;
      var label = box ? $('legend', box) : $('label', host);
      if (label && label !== el.closest('label')) label.appendChild(n); else host.appendChild(n);
    }
    function clear() {
      host.classList.remove('prefilled');
      $$('.prefilled-check', host).forEach(function (l) { l.classList.remove('prefilled-check'); });
      var n2 = $('.prefill-note', host); if (n2) n2.remove();
    }
    el.addEventListener('input', clear, { once: true });
    el.addEventListener('change', clear, { once: true });
  }
  /* Put the fields in the form. Returns { filled, kept }: how many were filled and how many were
     left alone because the breeder had already filled them. */
  function applyPrefill(d, form, r, replace) {
    var filled = 0, kept = 0, f = r.fields || {};
    // The breed first: choosing it redraws the health test list the tests are then ticked in.
    var order = Object.keys(f).sort(function (a, b) { return (a === 'breed' ? -1 : 0) - (b === 'breed' ? -1 : 0); });
    order.forEach(function (k) {
      var v = f[k];
      if (k === 'health_tests') {
        var have = $$('[name=test]:checked', form).map(function (c) { return c.value; });
        var add = v.filter(function (t) { return have.indexOf(t) < 0; });
        if (!add.length) return;
        var slot = $('#pa-tests-slot', d), breedSel = $('#pa-breed', d);
        if (slot) slot.innerHTML = testPicks(breedSel ? breedSel.value : '', have.concat(add), '');
        var set = $('#pa-tests', d);
        add.forEach(function (t) { var c = $('[name=test][value="' + t + '"]', form); if (c) markFilled(c, set); });
        filled++;
        return;
      }
      var el = $('[name="' + k + '"]', form);
      if (!el || el.disabled) return;
      if (String(el.value || '').trim() && !replace) { if (String(el.value).trim() !== String(v)) kept++; return; }
      if (el.tagName === 'SELECT') {
        var ok = Array.prototype.some.call(el.options, function (o) { return (o.value || o.text) === v; });
        if (!ok || el.value === v) return;
        el.value = v;
        el.dispatchEvent(new Event('change'));
      } else {
        if (el.value === v) return;
        el.value = v;
      }
      var more = el.closest('details'); if (more) more.open = true;
      markFilled(el);
      filled++;
    });
    (r.includes || []).forEach(function (name) {
      var c = $('[name=inc][value="' + name + '"]', form);
      if (!c || c.checked || c.disabled) return;
      c.checked = true;
      markFilled(c, c.closest('.includes-field'));
      filled++;
    });
    // The quality prompts follow the form (workplan A21).
    form.dispatchEvent(new Event('input'));
    return { filled: filled, kept: kept };
  }
  /* Read each file and fill the form's empty fields from it, one after another. Resolves with the
     sentence to show and the files read, so the caller can keep or upload them. Shared by the Fill
     from a document box on a new record and by Upload documents on a saved puppy (Alex, 2026-12-06). */
  function fillFrom(d, form, owner, opts, files, replace, say) {
    var max = (state.listings && state.listings.max_doc_bytes) || (state.parents && state.parents.max_doc_bytes) || 10485760;
    var q = '?form=' + owner + (opts.sex ? '&sex=' + encodeURIComponent(opts.sex) : '') + (opts.litter ? '&litter=' + encodeURIComponent(opts.litter) : opts.breed ? '&breed=' + encodeURIComponent(opts.breed) : '');
    var filled = 0, kept = 0, read = [], notes = [], bad = false, done = 0;
    // Alex, 2026-12-18, from Mary. Three documents are read at once, which is what made four take
    // minutes, and each fills the form in the order chosen, so the first document still wins a field.
    if (say) say(files.length > 1 ? 'Reading ' + files.length + ' documents. A photo of a page can take up to half a minute.' : 'Reading ' + files[0].name + '. A photo of a page can take up to half a minute.');
    return eachLimit(files, 3, function (file) {
      if (file.size > max) return { big: true };
      return api('POST', '/api/extract' + q, undefined, file).then(function (r) {
        done++;
        if (say && files.length > 1) say('Read ' + done + ' of ' + files.length + ' documents.');
        return { r: r };
      }, function (err) { done++; return { err: err }; });
    }).then(function (results) {
      results.forEach(function (o, i) {
        var file = files[i];
        if (o.big) { notes.push(file.name + ' is larger than 10 MB. A scan at a lower resolution, or one page per file, will fit.'); bad = true; return; }
        if (o.err) { notes.push(file.name + ': ' + o.err.message); bad = true; return; }
        var r = o.r;
        if (r.empty) { notes.push(file.name + ': ' + (r.message || 'nothing in it fits this form.')); return; }
        var res = applyPrefill(d, form, r, replace);
        filled += res.filled; kept += res.kept;
        read.push({ file: file, kind: r.kind || 'other', title: r.title || '' });
        // A saved parent's sex comes from Add a mom or Add a dad, so a document for the other is only pointed out.
        if (opts.sex && r.sex && r.sex !== opts.sex) { notes.push(file.name + ' seems to be about a ' + (r.sex === 'male' ? 'male' : 'female') + ' dog, and this is a ' + (opts.sex === 'female' ? 'mom' : 'dad') + '.'); bad = true; }
      });
    }).then(function () {
      var names = read.map(function (h) { return h.file.name; });
      var head = filled ? 'Filled ' + plural(filled, 'field') + ' from ' + names.join(', ') + '. Each one is marked, so please check it, then Save.'
        : read.length ? 'Everything ' + (read.length > 1 ? 'these documents say' : 'this document says') + ' is already in the form, so no field changed.'
        : 'No field changed.';
      var keptNote = kept ? ' ' + (kept === 1 ? 'One field that was already filled in was left as it was.' : kept + ' fields that were already filled in were left as they were.') +
        (say ? ' To use what the document says instead, tick Replace and choose the document again.' : '') : '';
      return { text: head + keptNote + (notes.length ? ' ' + notes.join(' ') : ''), bad: bad || !read.length, read: read };
    });
  }
  function wirePrefill(d, form, owner, opts) {
    var box = $('[data-prefill]', d);
    if (!box) return;
    form.heldDocs = [];
    var input = $('input[type=file]', box), status = $('[data-pf-status]', box);
    function say(text, bad) { status.hidden = false; status.textContent = text; status.classList.toggle('error', !!bad); }
    // Alex, 2026-11-18. Several documents can be chosen at once. They are read one after another,
    // each filling only what is still empty, and each is kept to save with the record.
    input.addEventListener('change', function () {
      var files = Array.prototype.slice.call(input.files || []);
      if (!files.length) return;
      input.value = '';
      var fb = fileBusy(input, files.length > 1 ? 'Reading the documents…' : 'Reading the document…');
      fillFrom(d, form, owner, opts, files, $('[data-pf-replace]', box).checked, say).then(function (r) {
        fb.done();
        form.heldDocs = form.heldDocs.concat(r.read);
        say(r.text, r.bad);
      });
    });
  }
  /* After a save: the held documents go up as private documents of the saved record. A failure
     here does not undo the save, and says what happened. */
  function attachHeld(form, uploadPath) {
    var list = (form.heldDocs || []).slice();
    form.heldDocs = [];
    return eachLimit(list, 3, function (h) {
      var q = '?kind=' + encodeURIComponent(h.kind) + '&visibility=private&title=' + encodeURIComponent(h.title || '') + '&name=' + encodeURIComponent(h.file.name.replace(/\.[^.]+$/, ''));
      return api('POST', uploadPath + q, undefined, h.file).catch(function (err) { toast('Saved, but ' + h.file.name + ' was not added to the documents: ' + err.message); });
    }).then(function () { return list.length; });
  }

  // ------------------------------------------------------------ documents (workplan A20)
  /* Health records, guarantees and pedigrees, as a PDF or an image, for a puppy or a parent. Each is
     shown to families or kept for Puppy Connection staff only, and starts private until chosen. */
  function docKinds() { return (state.listings && state.listings.doc_kinds) || (state.parents && state.parents.doc_kinds) || {}; }
  /* Alex, 2026-12-06, from the approved editor. Each document is a tile with its name, which is
     renamed by clicking it, what it is, and a Families or Staff only switch, with rotate, open and
     remove in its menu. One Upload documents button reads each file for what it is and names it,
     and each starts as staff only. On a puppy, a tick box fills its empty fields from the files. */
  function docSection(docs, canEdit, owner, fill) {
    var K = docKinds();
    var max = (state.listings && state.listings.max_docs) || (state.parents && state.parents.max_docs) || 10;
    var room = canEdit && docs.length < max;
    var tiles = docs.map(function (doc) {
      var pub = doc.visibility === 'public', pdf = doc.content_type === 'application/pdf';
      var kinds = Object.keys(K).map(function (k) { return '<option value="' + esc(k) + '"' + (k === doc.kind ? ' selected' : '') + '>' + esc(K[k]) + '</option>'; }).join('');
      /* Alex, 2026-11-01. Each document shows as a preview, an image as itself and a PDF as its
         first page, so a sideways or upside-down scan is seen before families see it. */
      return '<div class="doc" data-id="' + esc(doc.id) + '">' +
        '<a class="doc-preview" href="' + esc(doc.file) + '" target="_blank" rel="noopener" aria-label="Open ' + esc(doc.title) + '" data-doc-preview="' + (pdf ? 'pdf' : 'image') + '" data-type="' + esc(doc.content_type) + '">' +
          (pdf ? '<span class="doc-pdf-label">PDF</span>' : '<img src="' + esc(doc.file) + '" alt="" loading="lazy">') + '</a>' +
        '<div class="doc-body">' +
          (canEdit ? '<button type="button" class="doc-name" data-doc-rename title="Rename">' + esc(doc.title) + '</button>' +
              '<span class="doc-kind"><select data-doc-kind aria-label="What ' + esc(doc.title) + ' is">' + kinds + '</select><span class="muted">, ' + (pdf ? 'PDF' : 'photo') + '</span></span>' +
              '<span class="doc-who" role="group" aria-label="Who can see ' + esc(doc.title) + '">' +
                '<button type="button" data-doc-vis="public" aria-pressed="' + pub + '" title="Shown on the ' + (owner === 'parent' ? 'puppy pages of this parent&#39;s litters' : 'puppy page') + '">Families</button>' +
                '<button type="button" data-doc-vis="private" aria-pressed="' + !pub + '" title="Only Puppy Connection staff can see it">Staff only</button></span>'
            : '<a class="doc-name" href="' + esc(doc.file) + '" target="_blank" rel="noopener">' + esc(doc.title) + '</a><span class="muted small">' + esc(doc.kind_label) + ', ' + (pdf ? 'PDF' : 'photo') + '</span>' +
              '<span class="pill ' + (pub ? 'pill-ok' : '') + '">' + (pub ? 'Families can see it' : 'Puppy Connection only') + '</span>') +
        '</div>' +
        (canEdit ? dotsMenu('Options for ' + doc.title, '<button type="button" role="menuitem" data-doc-rename>Rename</button>' +
          '<button type="button" role="menuitem" data-doc-rot="270">Rotate left</button><button type="button" role="menuitem" data-doc-rot="90">Rotate right</button>' +
          '<a role="menuitem" href="' + esc(doc.file) + '" target="_blank" rel="noopener">Open</a>' +
          '<button type="button" role="menuitem" class="x" data-doc-remove>Remove</button>') : '') + '</div>';
    }).join('');
    var reads = !!(state.config && state.config.prefill);
    return pn('Documents',
      (docs.length ? '<div class="doc-grid">' + tiles + '</div>' : '<p class="hint" style="margin:0">No documents yet.</p>') +
      (room ? '<div class="doc-form"><input id="doc-file-' + owner + '" type="file" accept="application/pdf,image/jpeg,image/png,image/webp" multiple hidden>' +
        (fill && reads ? '<label class="check doc-fill"><input type="checkbox" data-doc-fill checked><span>Fill in empty fields from them</span></label>' : '') +
        '<p class="hint" style="margin:0">Health records and pedigrees, as a PDF or a photo of the page, up to 10 MB each. Each file is named and sorted for you, and starts as staff only.</p>' +
        '<p class="error" data-doc-error hidden></p><p class="hint" data-doc-status role="status" hidden></p></div>' : ''),
      (docs.length ? pnCount(docs.length) : '') + PN_SP + (room ? '<label for="doc-file-' + owner + '" class="btn btn-sm">Upload documents</label>' : ''),
      'docs');
  }
  /* pdf.js (Mozilla, Apache 2.0, the legacy build of 6.2.108 under /vendor/pdfjs) draws the first
     page of each PDF as its preview. It loads only when a drawer shows a PDF. If it cannot load or
     cannot read a file, the preview stays a plain PDF link the breeder can open. */
  var PDFJS_V = '6.2.108', pdfLib = null;
  function loadPdfJs() {
    if (!pdfLib) pdfLib = import('/vendor/pdfjs/pdf.min.mjs?v=' + PDFJS_V).then(function (m) {
      m.GlobalWorkerOptions.workerSrc = '/vendor/pdfjs/pdf.worker.min.mjs?v=' + PDFJS_V;
      return m;
    });
    return pdfLib;
  }
  function pdfPreviews(sec) {
    var boxes = $$('[data-doc-preview="pdf"]', sec);
    if (!boxes.length) return;
    loadPdfJs().then(function (lib) {
      boxes.forEach(function (box) {
        var task = lib.getDocument({ url: box.getAttribute('href'), isEvalSupported: false, withCredentials: true });
        task.promise.then(function (pdf) {
          return pdf.getPage(1).then(function (page) {
            // The viewport carries the page's own rotation, so a turned PDF shows turned.
            var one = page.getViewport({ scale: 1 });
            var ratio = window.devicePixelRatio || 1;
            var scale = Math.min((box.clientWidth || 96) / one.width, (box.clientHeight || 124) / one.height) * ratio;
            var vp = page.getViewport({ scale: scale });
            var c = document.createElement('canvas');
            c.width = Math.ceil(vp.width); c.height = Math.ceil(vp.height);
            c.style.width = (vp.width / ratio) + 'px'; c.style.height = (vp.height / ratio) + 'px';
            return page.render({ canvas: c, canvasContext: c.getContext('2d'), viewport: vp }).promise.then(function () {
              box.innerHTML = ''; box.appendChild(c); box.classList.add('has-page');
              task.destroy();
            });
          });
        }).catch(function () { task.destroy(); });
      });
    }).catch(function () { /* the PDF label stays as the link */ });
  }
  /* An image is turned in the browser: drawn on a canvas a quarter or half turn round and sent back
     as the same kind of file. A Worker has no image library to do it. The image comes from the
     breeder's own same-origin copy, so the canvas can be read. */
  function turnImage(src, type, turn) {
    return new Promise(function (resolve, reject) {
      var img = new Image();
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight, side = turn % 180 !== 0;
        var c = document.createElement('canvas');
        c.width = side ? h : w; c.height = side ? w : h;
        var g = c.getContext('2d');
        g.translate(c.width / 2, c.height / 2);
        g.rotate(turn * Math.PI / 180);
        g.drawImage(img, -w / 2, -h / 2);
        c.toBlob(function (out) { if (out) resolve(out); else reject(new Error('This image could not be turned in this browser.')); }, type, 0.92);
      };
      img.onerror = function () { reject(new Error('The image could not be opened to turn it.')); };
      img.src = src + (src.indexOf('?') >= 0 ? '&' : '?') + 't=' + Date.now();
    });
  }
  function wireDocs(d, canEdit, uploadPath, reopen, fill) {
    var sec = $('.docs', d);
    if (!sec) return;
    pdfPreviews(sec);
    if (!canEdit) return;
    $$('[data-doc-rot]', sec).forEach(function (b) {
      b.addEventListener('click', function () {
        var li = b.closest('.doc'), prev = $('[data-doc-preview]', li), turn = Number(b.dataset.docRot);
        var path = '/api/documents/' + li.dataset.id + '/rotate?turn=' + turn;
        $$('[data-doc-rot]', li).forEach(function (o) { o.disabled = true; });
        li.classList.add('is-turning');
        var go = prev.dataset.docPreview === 'pdf' ? api('POST', path, {})
          : turnImage(prev.getAttribute('href'), prev.dataset.type, turn).then(function (blob) { return api('POST', path, undefined, blob); });
        go.then(function () { toast(turn === 90 ? 'Turned right' : 'Turned left'); reopen(); })
          .catch(function (err) { li.classList.remove('is-turning'); $$('[data-doc-rot]', li).forEach(function (o) { o.disabled = false; }); toast(err.message); });
      });
    });
    var form = $('.doc-form', sec), errBox = form && $('[data-doc-error]', form), status = form && $('[data-doc-status]', form);
    var max = (state.listings && state.listings.max_doc_bytes) || (state.parents && state.parents.max_doc_bytes) || 10485760;
    if (form) $('input[type=file]', form).addEventListener('change', function () {
      var input = this, files = Array.prototype.slice.call(input.files || []);
      if (!files.length) return;
      errBox.hidden = true; status.hidden = true;
      var room = (state.listings && state.listings.max_docs) || (state.parents && state.parents.max_docs) || 10;
      room -= $$('.doc', sec).length;
      var big = files.filter(function (f) { return f.size > max; });
      var go = files.filter(function (f) { return f.size <= max; });
      var over = go.length > room ? go.slice(room) : [];
      go = go.slice(0, Math.max(room, 0));
      var failed = [];
      var tick = $('[data-doc-fill]', form), filling = !!(fill && tick && tick.checked && go.length);
      var fb = fileBusy(input, go.length > 1 ? 'Uploading ' + go.length + ' files…' : 'Uploading…');
      // The fields fill first, while the form is on the screen, and then each file goes up.
      if (filling) fb.set(go.length > 1 ? 'Reading the documents…' : 'Reading the document…');
      input.work = (filling ? fill(go) : Promise.resolve(null)).then(function (said) {
        // Alex, 2026-12-18, from Mary. A file the fill has just read goes up with the kind and name
        // that read gave it, so it is not read a second time, and three go up at once.
        var known = (said && said.read) || [], sent = 0;
        fb.set(go.length > 1 ? 'Uploading ' + go.length + ' files…' : 'Uploading…');
        return eachLimit(go, 3, function (file) {
          var r = known.filter(function (h) { return h.file === file; })[0];
          var q = '?kind=' + (r ? encodeURIComponent(r.kind) : 'auto') + '&visibility=private&title=' + encodeURIComponent(r && r.title || '') +
            '&name=' + encodeURIComponent(file.name.replace(/\.[^.]+$/, ''));
          return api('POST', uploadPath + q, undefined, file).then(function () {
            sent++;
            if (go.length > 1) fb.set('Uploaded ' + sent + ' of ' + go.length + '…');
          }, function (err) { failed.push(file.name + ': ' + err.message); });
        }).then(function () { return said; });
      }).then(function (said) {
        fb.done(); input.value = '';
        var added = go.length - failed.length;
        var notes = failed.concat(big.map(function (b) { return b.name + ' is larger than 10 MB. A scan at a lower resolution, or one page per file, will fit.'; }))
          .concat(over.length ? [plural(over.length, 'file') + ' did not fit, as each record holds up to ' + (room + $$('.doc', sec).length) + ' documents.'] : []);
        if (!added) { errBox.hidden = false; errBox.textContent = notes.join(' '); return notes.join(' '); }
        toast((added === 1 ? 'Document added, for Puppy Connection staff only' : added + ' documents added, for Puppy Connection staff only') + (notes.length ? '. ' + notes.join(' ') : ''));
        // The drawer redraws with the new documents, and edits not yet saved, filled ones included, come back with it.
        return Promise.resolve(reopen()).then(function () {
          var st = said && $('.docs [data-doc-status]');
          if (st) { st.hidden = false; st.textContent = said.text; st.classList.toggle('error', !!said.bad); }
          return notes.join(' ');
        });
      });
    });
    $$('[data-doc-vis]', sec).forEach(function (b) {
      b.addEventListener('click', function () {
        if (b.getAttribute('aria-pressed') === 'true') return;
        var group = $$('[data-doc-vis]', b.closest('.doc'));
        group.forEach(function (o) { o.disabled = true; });
        api('PUT', '/api/documents/' + b.closest('.doc').dataset.id, { visibility: b.dataset.docVis })
          .then(function () { toast(b.dataset.docVis === 'public' ? 'Families can see it now' : 'Kept for Puppy Connection staff only'); reopen(); })
          .catch(function (err) { group.forEach(function (o) { o.disabled = false; }); toast(err.message); });
      });
    });
    $$('[data-doc-kind]', sec).forEach(function (sel) {
      sel.addEventListener('change', function () {
        sel.disabled = true;
        api('PUT', '/api/documents/' + sel.closest('.doc').dataset.id, { kind: sel.value })
          .then(function () { toast('Saved as ' + docKinds()[sel.value]); reopen(); })
          .catch(function (err) { sel.disabled = false; toast(err.message); });
      });
    });
    // Click the name, or Rename in the menu, to type a new one. Enter or leaving the box saves it, and Escape keeps the old name.
    $$('[data-doc-rename]', sec).forEach(function (b) {
      b.addEventListener('click', function () {
        var tile = b.closest('.doc'), nm = $('.doc-name', tile);
        if (!nm || nm.tagName !== 'BUTTON') return;
        var old = nm.textContent;
        var inp = document.createElement('input');
        inp.type = 'text'; inp.className = 'doc-name-edit'; inp.maxLength = 120; inp.value = old; inp.setAttribute('aria-label', 'Document name');
        nm.replaceWith(inp); inp.focus(); inp.select();
        var done = false;
        function finish(save) {
          if (done) return; done = true;
          var v = inp.value.trim();
          if (!save || !v || v === old) { inp.replaceWith(nm); nm.focus(); return; }
          inp.disabled = true;
          api('PUT', '/api/documents/' + tile.dataset.id, { title: v }).then(function () { toast('Renamed'); reopen(); })
            .catch(function (err) { inp.replaceWith(nm); toast(err.message); });
        }
        inp.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') { e.preventDefault(); finish(true); }
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
        });
        inp.addEventListener('blur', function () { finish(true); });
      });
    });
    $$('[data-doc-remove]', sec).forEach(function (b) {
      b.addEventListener('click', function () {
        if (!pcConfirm(b, 'Remove this document?', { yes: 'Remove', danger: true })) return;
        api('DELETE', '/api/documents/' + b.closest('.doc').dataset.id).then(function () { toast('Document removed'); reopen(); }).catch(function (err) { toast(err.message); });
      });
    });
  }

  // ------------------------------------------------------------ listing quality prompts (workplan A21)
  /* What would make a listing stronger, worked out from the form as the breeder types. It never
     blocks a save or a payment. Each line says what is missing and what to add. */
  // A description under SHORT_DESC characters, or with only one sentence, counts as one line.
  var GOOD_PHOTOS = 3, SHORT_DESC = 60;
  function qualityGaps(x, litter, form) {
    var v = function (name) { var el = form && $('[name=' + name + ']', form); return el ? String(el.value || '').trim() : String((x && x[name]) || '').trim(); };
    var gaps = [];
    var desc = v('description');
    if (!desc) gaps.push(['desc', 'Add a description. A few sentences about the puppy\'s personality, size and what it is used to help families decide.']);
    else if (desc.length < SHORT_DESC || !/[.!?]\s+\S/.test(desc)) gaps.push(['desc', 'The description is one line. A few more sentences about the puppy\'s personality, size and what it is used to help families decide.']);
    var site = state.me && state.me.profile && state.me.profile.website_url;
    if (site && !v('breeder_url')) gaps.push(['link', 'No link to ' + (x && x.name ? x.name + '\'s' : 'the puppy\'s') + ' page on your website. Families who apply on your site get there from this link, so add it under On your website.']);
    var healthDoc = x && (x.documents || []).some(function (d) { return d.kind === 'health'; });
    if (!v('health_notes') && !v('vaccinations') && !v('deworming') && !healthDoc) gaps.push(['health', 'No health details yet. Add vaccinations, deworming or health notes, or upload a health record.']);
    if (!litter || (!litter.mom_id && !litter.dad_id)) gaps.push(['parents', 'No mom or dad yet. They are optional, and families like to see both parents, so pick or add them in the puppy\'s ' + (x ? 'Litter and parents' : 'Litter') + ' panel.']);
    else if (!litter.mom_id || !litter.dad_id) gaps.push(['parents', 'Only the ' + (litter.mom_id ? 'mom' : 'dad') + ' is picked. Pick the ' + (litter.mom_id ? 'dad' : 'mom') + ' too, so families see both parents.']);
    var photos = x ? x.photos.filter(function (ph) { return ph.quality !== 'sent_back' && ph.quality !== 'review'; }).length : 0;
    if (photos < GOOD_PHOTOS) gaps.push(['photos', (x ? (photos ? 'Only ' + plural(photos, 'photo') + '.' : 'No photos yet.') : 'Add photos once the puppy is saved.') + ' At least ' + GOOD_PHOTOS + ' clear photos from different angles show families the puppy well.']);
    if (litter && !litter.born_on) gaps.push(['born', 'The litter has no birth date, so families cannot see the puppy\'s age.']);
    return gaps;
  }
  function qualityBox(x, litter, form) {
    var gaps = qualityGaps(x, litter, form);
    if (!gaps.length) return '<div class="quality quality-ok"><b>This listing has what families look for.</b></div>';
    return '<div class="quality"><b>Make this listing stronger</b><ul>' + gaps.map(function (g) { return '<li data-gap="' + g[0] + '">' + esc(g[1]) + '</li>'; }).join('') + '</ul>' +
      '<p class="hint" style="margin:.3rem 0 0">You can still save and list it as it is.</p></div>';
  }

  // ------------------------------------------------------------ pay
  function pay() {
    var me = state.me;
    var q = state.route.split('?')[1] || '';
    loadListings().then(function (L) {
      var rows = [];
      L.litters.forEach(function (l) {
        l.puppies.forEach(function (x) { if (x.publication_state !== 'archived') rows.push({ x: x, breed: l.breed_name, l: l }); });
      });
      var ready = rows.filter(function (r) { return !r.x.pay_block; });
      var litterIds = [], litterName = {};
      // Named by its puppies, because two litters of one breed born the same day read alike.
      ready.forEach(function (r) {
        if (litterIds.indexOf(r.l.id) < 0) { litterIds.push(r.l.id); litterName[r.l.id] = r.breed + ': ' + r.x.name; } else litterName[r.l.id] += ', ' + r.x.name;
      });
      var blocked = rows.filter(function (r) { return r.x.pay_block && !r.x.is_public; });
      var onPlan = L.plan && L.plan.plan;
      var html = head(L.list_free ? 'List your puppies' : 'Pay to list', L.list_free ? 'Choose the puppies to put on the site.' : onPlan ? 'Your plan lists a puppy with no checkout while it has room. Past the limit, each extra puppy costs ' + esc(money(L.fee_cents)) + ' to list ' + term(L) + '.'
        : 'Each puppy costs ' + esc(money(L.fee_cents)) + ' to list ' + term(L) + '. Pay for a whole litter at once.') + planLine() +
        (q.indexOf('canceled=1') >= 0 ? '<p class="notice">Payment canceled. Nothing was charged, and the puppies are free to pay for again.</p>' : '') +
        '';
      if (me.status !== 'approved') html += '<p class="notice">Payments open once your account is approved and active.</p>';
      html += '<form id="payform" class="card"><h2>Ready to list</h2>' +
        (ready.length ? '<label class="check" for="all" style="margin-bottom:.4rem"><input type="checkbox" id="all" aria-label="Select all"> Select all</label>' + ready.map(function (r) {
          var img = r.x.photos[0] ? '<img class="thumb" src="' + esc(cardUrl(r.x.photos[0].url)) + '" alt="">' : '<div class="thumb-empty">No photo</div>';
          return '<label class="pay-row check"><input type="checkbox" name="p" value="' + esc(r.x.id) + '" data-litter="' + esc(r.l.id) + '" aria-label="' + esc('Pay for ' + r.x.name) + '">' + img +
            '<span><b>' + esc(r.x.name) + '</b> <span class="muted">' + esc(r.breed) + '</span><br><span class="why">' +
            (r.x.publication_state === 'published' ? 'Renew, listed until ' + esc(day(r.x.expires_at)) : r.x.publication_state === 'expired' ? 'Listing ended, renew it' : 'Draft') + '</span>' +
            // Workplan A21. What would make it stronger, before the breeder pays. It never blocks.
            (function (g) { return g.length ? '<br><span class="why quality-note">Could be stronger: ' + esc(g.map(function (x) { return { desc: 'a fuller description', health: 'health details', parents: 'both parents', photos: 'more photos', born: 'a birth date', link: 'the link to its page on your website' }[x[0]]; }).join(', ')) + '. <a href="#/litters?photos=' + esc(r.x.id) + '">Open it</a></span>' : ''; })(qualityGaps(r.x, r.l, null)) + '</span></label>';
        }).join('') : '<p class="muted">Nothing is ready to pay for right now. A puppy shows here once it has a price and enough photos, which you add in <a href="#/litters">Litters and puppies</a>.</p>') +
        '<div class="total" style="margin-top:1rem"><span>Total</span><b id="total">$0</b></div>' +
        '<div class="btn-row"><button class="btn btn-gold" type="submit" id="paybtn" disabled>Continue to payment</button>' +
        // Alex, 2026-11-07. Only in an operator's Manage as session, and the portal refuses it from any other.
        (me.operator && ready.length ? '<button class="btn" type="button" id="compbtn" disabled>List without payment</button>' : '') + '</div>' +
        (me.operator && litterIds.length > 1 ? '<p class="small muted" style="margin-top:.6rem">Select a litter: ' + litterIds.map(function (id) {
          return '<button class="btn btn-sm" type="button" data-pick-litter="' + esc(id) + '">' + esc(litterName[id]) + '</button>';
        }).join(' ') + '</p>' : '') + '</form>';
      if (blocked.length) {
        html += '<div class="card"><h2>Not ready yet</h2>' + blocked.map(function (r) {
          return '<div class="pay-row"><span><b>' + esc(r.x.name) + '</b> <span class="muted">' + esc(r.breed) + '</span><br><span class="why">' + esc(standing(r.x).text) + '</span></span></div>';
        }).join('') + '</div>';
      }
      shell(html, true);
      var form = $('#payform');
      // Subscription plans. The plan takes as many of the ticked puppies as it has room for, and the rest are single listings.
      var room = L.list_free ? Infinity : L.plan && L.plan.plan && !L.plan.reason ? L.plan.room : 0;
      function update() {
        var n = $$('input[name=p]:checked', form).length;
        var free = Math.min(n, room), paid = n - free;
        $('#total').textContent = money(paid * L.fee_cents) || '$0';
        $('#paybtn').disabled = !n;
        $('#paybtn').textContent = !n ? (room ? 'List' + noFee() : 'Continue to payment')
          : !paid ? 'List ' + (n === 1 ? '1 puppy' : n + ' puppies') + noFee()
          : free ? 'List ' + free + ' on your plan and pay ' + money(paid * L.fee_cents) + ' for ' + paid + ' more'
          : 'Pay ' + money(n * L.fee_cents) + ' for ' + n + ' listing' + (n === 1 ? '' : 's');
        var cb = $('#compbtn'); if (cb) { cb.disabled = !n; cb.textContent = n ? 'List ' + n + ' without payment' : 'List without payment'; }
      }
      $$('[data-pick-litter]', form).forEach(function (b) {
        b.addEventListener('click', function () { $$('input[name=p]', form).forEach(function (c) { c.checked = c.dataset.litter === b.dataset.pickLitter; }); update(); });
      });
      var comp = $('#compbtn');
      if (comp) comp.addEventListener('click', function () {
        var ids = $$('input[name=p]:checked', form).map(function (c) { return c.value; });
        pcChoose('List ' + (ids.length === 1 ? 'this puppy' : 'these ' + ids.length + ' puppies') + ' without payment? Choose Listing package when the listing package the breeder bought covers it, or Free when Puppy Connection waives the fee.',
          [['package', 'Listing package'], ['free', 'Free']]).then(function (basis) {
          if (!basis) return;
          comp.disabled = true;
          api('POST', '/api/listings/comp', { puppy_ids: ids, basis: basis }).then(function (r) {
            state.listings = null;
            toast('Listed ' + r.listed + (r.listed === 1 ? ' puppy' : ' puppies') + (basis === 'package' ? ' under the package' : ' free'));
            pay();
          }).catch(function (err) { comp.disabled = false; showError(form, err); });
        });
      });
      $$('input[name=p]', form).forEach(function (c) { c.addEventListener('change', update); });
      var all = $('#all'); if (all) all.addEventListener('change', function () { $$('input[name=p]', form).forEach(function (c) { c.checked = all.checked; }); update(); });
      var pre = (q.match(/(?:^|&)p=([^&]+)/) || [])[1];
      if (pre) { var pc = $$('input[name=p]', form).filter(function (c) { return c.value === decodeURIComponent(pre); })[0]; if (pc) { pc.checked = true; update(); pc.closest('.pay-row').scrollIntoView({ block: 'center' }); } }
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        var ids = $$('input[name=p]:checked', form).map(function (c) { return c.value; });
        $('#paybtn').disabled = true;
        var free = ids.slice(0, room), paid = ids.slice(room);
        var listed = free.length ? api('POST', '/api/listings/plan', { puppy_ids: free }) : Promise.resolve(null);
        listed.then(function (r) {
          if (!paid.length) { state.listings = null; toast(planListed(r)); pay(); return null; }
          return api('POST', '/api/checkouts', { puppy_ids: paid }).then(function (c) { location.href = c.url; });
        }).catch(function (err) { $('#paybtn').disabled = false; state.listings = null; showError(form, err); });
      });
    });
  }

  // ------------------------------------------------------------ plan (lib/plans.js)
  /* Subscription plans (Amber, 2026-12-24). The plan a kennel is on, its places in use, the plans it can
     choose, and a calculator that puts single listings beside each plan. Premier is in P.plans only
     where Puppy Connection turned it on for the kennel. */
  function planCost(P, n) {
    var rows = [{ key: 'single', name: 'Single listings', cents: n * P.fee_cents, note: money(P.fee_cents) + ' each, paid once per puppy' }];
    P.plans.forEach(function (p) {
      /* Past a plan's limit each extra puppy is a single listing, counted as if all were on the site together. */
      var extra = Math.max(0, n - p.limit);
      rows.push({ key: p.key, name: p.name + ', up to ' + p.limit + ' puppies', cents: p.price_cents + extra * P.fee_cents,
        note: extra ? money(p.price_cents) + ' a month, and ' + extra + ' single listing' + (extra === 1 ? '' : 's') + ' past its limit if all are on the site together' : 'a month, however many you list' });
    });
    var best = rows.reduce(function (a, b) { return b.cents < a.cents ? b : a; });
    return { rows: rows, best: best };
  }
  /* From how many puppies a month a price costs less than paying the single listing for each. */
  function paysFrom(P, cents) { return Math.floor(cents / P.fee_cents) + 1; }
  function calculator(P, n) {
    var c = planCost(P, n);
    return '<div class="table-wrap"><table class="list plan-calc"><thead><tr><th>Way to list</th><th class="num">Cost for the month</th></tr></thead><tbody>' +
      c.rows.map(function (r) {
        return '<tr' + (r === c.best ? ' class="total-row"' : '') + '><td><b>' + esc(r.name) + '</b>' + (r === c.best ? ' <span class="pill pill-ok">Costs least</span>' : '') +
          '<br><span class="muted small">' + esc(r.note) + '</span></td><td class="num">' + esc(money(r.cents) || '$0') + '</td></tr>';
      }).join('') + '</tbody></table></div>';
  }
  function planScreen() {
    var me = state.me, q = state.route.split('?')[1] || '';
    api('GET', '/api/plan').then(function (P) {
      var cur = P.current;
      var html = head('Plan', 'A plan lists every puppy you add, up to its limit of puppies on the site at the same time, for one price a month.') +
        (P.practice ? '<p class="notice notice-sim">Practice plans. No card is charged.</p>' : '') +
        (q.indexOf('started=1') >= 0 ? '<p class="notice notice-ok">Your plan has started. Add a puppy and press List, and it goes on the site with no checkout.</p>' : '') +
        (q.indexOf('pending=1') >= 0 ? '<p class="notice">Your payment is being confirmed. The plan shows here as soon as it is.</p>' : '') +
        (q.indexOf('canceled=1') >= 0 ? '<p class="notice">Nothing was charged and no plan was started.</p>' : '');
      if (!P.on) { shell(html + '<p class="notice">Plans are not open yet.</p>', true); return; }
      if (me.status !== 'approved') html += '<p class="notice">Plans open once your account is approved and active.</p>';
      if (cur) {
        var pct = Math.min(100, Math.round(100 * cur.in_use / cur.limit));
        html += '<section class="card" id="plan-current"><h2>' + esc(cur.name) + ', up to ' + cur.limit + ' puppies</h2>' +
          '<p class="plan-count"><b>' + cur.in_use + ' of ' + cur.limit + '</b> places in use</p>' +
          '<div class="plan-meter" role="img" aria-label="' + cur.in_use + ' of ' + cur.limit + ' places in use"><span style="width:' + pct + '%"></span></div>' +
          '<p class="muted">' + esc(money(cur.price_cents)) + ' a month. A place is used by a puppy listed on the plan that is still available or pending. Marking a puppy placed frees its place.</p>' +
          (cur.status === 'past_due' ? '<p class="notice notice-alert"><b>The last payment did not go through.</b> Stripe tries the card again over the next days. Your listings stay on the site, and new plan listings are paused until it is paid. Update your card to put it right.</p>' : '') +
          (cur.stopping ? '<p class="notice"><b>This plan stops on ' + esc(day(cur.current_period_end)) + '.</b> Until then it works as usual. On that day the puppies listed on the plan come off the site, and each can be listed again for ' + esc(money(P.fee_cents)) + '. Puppies you paid a single listing for stay up.</p>'
            : cur.current_period_end && cur.status === 'active' ? '<p class="muted small">Next payment on ' + esc(day(cur.current_period_end)) + '.</p>' : '') +
          (cur.room <= 0 && cur.status === 'active' ? '<p class="notice"><b>Every place is in use.</b> An extra puppy is ' + esc(money(P.fee_cents)) + ' as a single listing on the Pay to list screen.' + nextUp(P) + '</p>' : '') +
          '<div class="btn-row">' + (P.practice ? '' : '<button class="btn" type="button" id="plan-card">Update card</button>') +
          (cur.stopping ? '<button class="btn btn-primary" type="button" id="plan-keep">Keep my plan</button>' : '<button class="btn btn-danger" type="button" id="plan-stop">Stop plan</button>') + '</div></section>';
      }
      html += '<section class="card"><h2>' + (cur ? 'Change plan' : 'Choose a plan') + '</h2><div class="plan-grid">' + P.plans.map(function (p) {
        var mine = cur && cur.key === p.key;
        return '<div class="plan-card' + (mine ? ' plan-mine' : '') + '"><h3>' + esc(p.name) + '</h3><p class="plan-limit">Up to ' + p.limit + ' puppies</p>' +
          '<p class="plan-price"><b>' + esc(money(p.price_cents)) + '</b> a month</p>' +
          '<p class="muted small">Costs less than single listings from ' + paysFrom(P, p.price_cents) + ' new puppies a month.</p>' +
          (mine ? '<span class="pill pill-ok">Your plan</span>'
            : me.status !== 'approved' ? ''
            : '<button class="btn ' + (cur ? '' : 'btn-gold') + '" type="button" data-plan="' + esc(p.key) + '" data-name="' + esc(p.name) + '" data-limit="' + p.limit + '" data-price="' + p.price_cents + '">' +
              (cur ? (p.limit > cur.limit ? 'Move up to ' : 'Move down to ') + esc(p.name) : 'Choose ' + esc(p.name)) + '</button>') + '</div>';
      }).join('') + '</div>' +
        '<p class="muted small">Plans run month to month and you can stop at any time. The single listing at ' + esc(money(P.fee_cents)) + ' stays available, with or without a plan.</p>' +
        (P.premier ? '' : '<p class="plan-more">Have more than 50 puppies? ' + (P.contact_email ? '<a href="mailto:' + esc(P.contact_email) + '?subject=' + encodeURIComponent('Premium options for ' + (me.profile.business_name || 'my kennel')) + '">Ask about our premium options</a>.' : 'Ask about our premium options.') + '</p>') +
        '</section>';
      html += '<section class="card" id="plan-calc"><h2>Which costs less for you?</h2>' +
        '<div class="field" style="max-width:16rem"><label for="calc-n">Puppies you list in a month</label><input id="calc-n" type="number" inputmode="numeric" min="0" max="200" step="1" value="5"></div>' +
        '<div id="calc-out">' + calculator(P, 5) + '</div>' +
        '<p class="muted small">A single listing is paid once and stays up while you keep its photos current. A plan is paid every month and covers every puppy you list, up to its limit on the site at the same time. If you list a litter or two a year, single listings usually cost less.</p></section>';
      shell(html, true);
      var n = $('#calc-n');
      n.addEventListener('input', function () { $('#calc-out').innerHTML = calculator(P, Math.max(0, Math.min(200, Math.floor(Number(n.value) || 0)))); });
      var busy = function (b, promise, done) {
        b.disabled = true;
        promise.then(done).catch(function (err) { b.disabled = false; showError(b.closest('.card'), err); });
      };
      $$('[data-plan]').forEach(function (b) {
        b.addEventListener('click', function () {
          var d = b.dataset, label = d.name + ', up to ' + d.limit + ' puppies, ' + money(Number(d.price)) + ' a month';
          if (!cur) { busy(b, api('POST', '/api/plan/checkout', { plan: d.plan }), function (r) { location.href = r.url; }); return; }
          var up = Number(d.limit) > cur.limit;
          if (!pcConfirm(b, up ? 'Move up to ' + label + '? Your card is charged the difference for the rest of this month now, and the new limit starts straight away.'
            : 'Move down to ' + label + '? The lower price starts with your next payment, and what you already paid for this month is credited to it.', { yes: up ? 'Move up' : 'Move down' })) return;
          busy(b, api('POST', '/api/plan/change', { plan: d.plan }), function () { toast('You are now on ' + d.name); planScreen(); });
        });
      });
      var stop = $('#plan-stop');
      if (stop) stop.addEventListener('click', function () {
        if (!pcConfirm(stop, 'Stop your ' + cur.name + ' plan? It runs until ' + day(cur.current_period_end) + '. On that day the ' + plural(cur.in_use, 'puppy', 'puppies') + ' listed on the plan come off the site. Puppies you paid a single listing for stay up.', { yes: 'Stop plan', danger: true })) return;
        busy(stop, api('POST', '/api/plan/stop', {}), function () { toast('Your plan stops on ' + day(cur.current_period_end)); planScreen(); });
      });
      var keep = $('#plan-keep');
      if (keep) keep.addEventListener('click', function () { busy(keep, api('POST', '/api/plan/keep', {}), function () { toast('Your plan carries on'); planScreen(); }); });
      var card = $('#plan-card');
      if (card) card.addEventListener('click', function () { busy(card, api('POST', '/api/plan/card', {}), function (r) { location.href = r.url; }); });
    });
  }
  /* At the limit: when the next plan up would cost less than paying for extra puppies one at a time. */
  function nextUp(P) {
    var cur = P.current, next = null;
    P.plans.forEach(function (p) { if (p.limit > cur.limit && p.price_cents > cur.price_cents && (!next || p.limit < next.limit)) next = p; });
    if (!next) return '';
    var diff = next.price_cents - cur.price_cents;
    return ' ' + next.name + ' lists up to ' + next.limit + ' puppies for ' + money(diff) + ' more a month, which costs less than single listings from ' + paysFrom(P, diff) + ' extra puppies a month.';
  }

  // ------------------------------------------------------------ payments
  function payments() {
    api('GET', '/api/checkouts').then(function (rows) {
      var label = { paid: '<span class="pill pill-ok">Paid</span>', open: '<span class="pill pill-gold">Open</span>', expired: '<span class="pill">Canceled or expired</span>',
        failed: '<span class="pill pill-alert">Failed</span>', needs_review: '<span class="pill pill-warn">Under review</span>', creating: '<span class="pill">Starting</span>' };
      shell(head('Payments', 'Every payment you have started. Receipts for paid listings come from Stripe by email.') + '<section class="panel">' +
        (rows.length ? '<div class="table-wrap"><table class="list"><thead><tr><th>Date</th><th>Puppies</th><th class="num">Amount</th><th>Status</th></tr></thead><tbody>' +
          rows.map(function (c) {
            return '<tr><td>' + esc(day(c.created_at)) + '</td><td>' + esc(c.puppies) + '</td><td class="num">' + esc(money(c.amount_total_cents)) + '</td><td>' + (label[c.status] || esc(c.status)) + '</td>' +
              // Alex, 2026-11-12. On a phone: the puppies with the amount and state at the right, then the date.
              '<td class="mcell">' + mrow({ name: esc(c.puppies), side: '<span class="mrow-price">' + esc(money(c.amount_total_cents)) + '</span>' + (label[c.status] || esc(c.status)), sub: esc(day(c.created_at)), title: c.puppies, acts: '' }) + '</td></tr>';
          }).join('') + '</tbody></table></div>' : empty('No payments yet', 'Payments appear here once you pay to list a puppy.', '<a class="btn" href="#/pay">Pay to list</a>')) + '</section>');
    });
  }

  // ------------------------------------------------------------ views and clicks (plan P2.5)
  function stats() {
    api('GET', '/api/stats').then(function (S) {
      var t = S.total;
      var me = state.me || {};
      var P = S.profile || { views: 0, clicks: 0, views_all: 0, clicks_all: 0 };
      shell(head('Views and clicks', 'How often families opened each puppy\'s page on the site, and how often they went on from it to reach you. Your own visits, and Puppy Connection\'s, are not counted, and nothing about the families themselves is kept.') +
        '<div class="stats">' +
        '<div class="stat"><b>' + t.views + '</b><span>Views in the last 30 days</span></div>' +
        '<div class="stat"><b>' + t.clicks + '</b><span>Clicks through to you in 30 days</span></div>' +
        '<div class="stat"><b>' + t.views_all + '</b><span>Views, all time</span></div>' +
        '<div class="stat"><b>' + t.clicks_all + '</b><span>Clicks, all time</span></div></div>' +
        '<section class="panel">' + (S.puppies.length ? '<div class="table-wrap"><table class="list"><thead><tr><th>Puppy</th><th class="num">Views</th><th class="num">Clicks</th>' +
          '<th class="num hide-sm">All-time views</th><th class="num hide-sm">All-time clicks</th></tr></thead><tbody>' +
          S.puppies.map(function (p) {
            return '<tr><td><b>' + esc(p.name) + '</b><span class="sub">' + esc(p.breed) + '</span></td><td class="num">' + p.views + '</td><td class="num">' + p.clicks + '</td>' +
              '<td class="num hide-sm">' + p.views_all + '</td><td class="num hide-sm">' + p.clicks_all + '</td></tr>';
          }).join('') + '<tr class="total-row"><td><b>Total</b></td><td class="num"><b>' + t.views + '</b></td><td class="num"><b>' + t.clicks + '</b></td>' +
          '<td class="num hide-sm"><b>' + t.views_all + '</b></td><td class="num hide-sm"><b>' + t.clicks_all + '</b></td></tr></tbody></table></div>'
          : empty('No views yet', 'Counts appear here once your puppies are listed and families start opening their pages.', '<a class="btn" href="#/litters">Litters and puppies</a>')) + '</section>' +
        // Alex, 2026-11-27. The breeder page itself, which families reach from the breeders list and from each puppy.
        '<section class="panel"><h2>Your breeder page</h2><div class="table-wrap"><table class="list"><thead><tr><th>Page</th><th class="num">Views</th><th class="num">Clicks</th>' +
          '<th class="num hide-sm">All-time views</th><th class="num hide-sm">All-time clicks</th></tr></thead><tbody><tr><td><b>Your breeder page</b>' +
          (me.site_url ? '<span class="sub"><a href="' + esc(me.site_url) + '" target="_blank" rel="noopener">Open it on the site</a></span>' : '') + '</td>' +
          '<td class="num">' + P.views + '</td><td class="num">' + P.clicks + '</td><td class="num hide-sm">' + P.views_all + '</td><td class="num hide-sm">' + P.clicks_all + '</td></tr></tbody></table></div></section>' +
        '<p class="hint">A view is counted each time a page opens, so a family that comes back on another day counts again. A click is counted when someone follows one of your links to reach you: your website, phone, email or Facebook, your own page for that puppy, or your deposit link. The last 30 days are today and the 29 days before.</p>');
    });
  }

  // ------------------------------------------------------------ account (plan P2.7, launch workplan A24 to A26)
  function personLine(m) {
    if (m.joined_at) return 'Signed in first on ' + esc(day(m.joined_at));
    if (m.invite_open_until) return 'Invited, link open until ' + esc(day(m.invite_open_until));
    return 'Added on ' + esc(day(m.added_at)) + ', not signed in yet';
  }

  /* The QR code is drawn by the vendored MIT generator (/qrcode.js), loaded only when it is needed. */
  function withQr(fn) {
    if (window.qrcode) return fn();
    var s = document.createElement('script'); s.src = '/qrcode.js?v=1'; s.onload = fn; s.onerror = fn; document.head.appendChild(s);
  }
  function qrSvg(text) {
    if (!window.qrcode) return '';
    var q = window.qrcode(0, 'M'); q.addData(text); q.make();
    return q.createSvgTag({ cellSize: 4, margin: 4, scalable: true, alt: 'QR code to scan with your authenticator app' });
  }

  function authenticatorDrawer() {
    api('POST', '/api/account/authenticator', {}).then(function (t) {
      withQr(function () {
        openDrawer('Set up an authenticator app',
          '<ol class="setup-steps"><li>Open an authenticator app on your phone, such as Google Authenticator, Microsoft Authenticator or 1Password.</li>' +
          '<li>Add an account and scan this code.</li></ol>' +
          '<div class="qr-box">' + qrSvg(t.uri) + '</div>' +
          '<p class="small">Cannot scan it? Type this key into the app instead, as a time-based key:</p><p class="secret-key"><code>' + esc(t.secret) + '</code></p>' +
          '<form id="totp-confirm" novalidate><div class="field"><label for="totp-code">The six numbers the app shows now</label>' +
          '<input id="totp-code" name="code" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required class="code-input"></div>' +
          '<div class="btn-row"><button class="btn btn-primary" type="submit">Turn on</button></div></form>',
        function (d) {
          var f = $('#totp-confirm', d);
          f.addEventListener('submit', function (e) {
            e.preventDefault();
            api('POST', '/api/account/authenticator/confirm', { code: $('#totp-code', d).value }).then(function (r) {
              $('.drawer-body', d).innerHTML = '<p><b>Your authenticator is on.</b> From now on, signing in asks for the six numbers from the app after your password.</p>' +
                '<p>Keep these recovery codes somewhere safe, away from your phone, such as printed in a drawer. If you lose your phone, each one signs you in once. This is the only time they are shown.</p>' +
                '<ul class="recovery-codes">' + r.recovery_codes.map(function (x) { return '<li><code>' + esc(x) + '</code></li>'; }).join('') + '</ul>' +
                '<div class="btn-row"><button class="btn btn-primary" type="button" id="codes-saved">I have saved these</button></div>';
              $('#codes-saved', d).addEventListener('click', function () { closeDrawer(); refreshMe().then(accountScreen); });
            }).catch(function (err) { showError(f, err); });
          });
        });
      });
    }).catch(function (err) { toast(err.message); });
  }

  function makeMainDrawer(m, A) {
    openDrawer('Make main contact',
      '<p><b>' + esc(m.name || m.email) + '</b> becomes the main contact for your kennel. Puppy Connection emails account notices to the main contact.</p>' +
      '<form id="main-form"><fieldset class="field"><legend>What happens to ' + esc(A.email) + '</legend>' +
      '<label class="check"><input type="radio" name="old" value="keep" checked> Keep it as a person who can sign in</label>' +
      '<label class="check"><input type="radio" name="old" value="remove"> Remove it, and sign it out everywhere</label></fieldset>' +
      '<div class="btn-row"><button class="btn btn-primary" type="submit">Make main contact</button></div></form>',
    function (d) {
      var f = $('#main-form', d);
      f.addEventListener('submit', function (e) {
        e.preventDefault();
        var keep = $('input[name=old]:checked', d).value === 'keep';
        api('POST', '/api/account/members/' + m.id + '/main', { keep_old: keep }).then(function (r) {
          closeDrawer();
          if (r && r.signed_out) { state.me = null; location.hash = '#/'; render(); toast('The main contact changed and you are signed out'); return; }
          toast('Main contact changed'); refreshMe().then(accountScreen);
        }).catch(function (err) { showError(f, err); });
      });
    });
  }

  function refreshMe() { return api('GET', '/api/me').then(function (me) { state.me = me; }); }

  /* Stripe Connect (docs/stripe-connect-plan.md, Alex 2026-11-27). The main contact links the Stripe
     account they already have or sets up a new one, and families then pay a puppy's deposit on its
     page, straight into that account. The card stays hidden until payments are switched on. */
  function stripeCard() {
    var box = $('#stripe-card');
    if (!box) return;
    var hq = location.hash.split('?')[1] || '', note = '';
    hq.split('&').forEach(function (kv) {
      var k = kv.split('=')[0], v = decodeURIComponent((kv.split('=')[1] || '').replace(/\+/g, ' '));
      if (k === 'stripe_error') note = '<p class="notice">' + esc(v) + '</p>';
      if (k === 'stripe' && v === 'linked') note = '<p class="notice">Your Stripe account is linked.</p>';
      if (k === 'stripe' && v === 'pending') note = '<p class="notice">Stripe has your details. Payments switch on as soon as Stripe finishes checking them.</p>';
      if (k === 'stripe' && v === 'ready') note = '<p class="notice">Your Stripe account is ready to take payments.</p>';
    });
    api('GET', '/api/stripe-connect').then(function (C) {
      if (C.mode === 'off') return;
      var a = C.account, main = C.can_manage, body;
      var share = C.fee_percent > 0 ? ' Puppy Connection keeps ' + esc(String(C.fee_percent)) + '% of each payment, and Stripe takes its card fee from the rest.' : ' Stripe takes its card fee from each payment.';
      if (!a) {
        body = '<p>Families can pay a deposit or the full price for a puppy right from its Puppy Connection page, and the money goes straight to your own Stripe account. Puppy Connection never holds it.' + share + ' After a deposit, you can send the family a link to pay the balance.</p>' +
          (main ? '<div class="btn-row"><button class="btn btn-primary" type="button" id="stripe-link">Link my Stripe account</button><button class="btn" type="button" id="stripe-new">Set up a new Stripe account</button></div>' +
            '<p class="small muted">Already take payments with Stripe? Link that account and sign in to Stripe when it asks. Otherwise Stripe walks you through setting one up, with your business, identity and bank details going to Stripe, not to Puppy Connection.</p>'
            : '<p class="small muted">The kennel\'s main contact can connect a Stripe account here.</p>');
      } else {
        var since = (a.how === 'linked' ? 'Linked' : 'Set up') + ' on ' + esc(day(a.connected_at));
        if (a.ready) {
          body = '<p><span class="pill pill-ok">On</span> Families can pay a deposit or the full price into your Stripe account ending ' + esc(a.ending) + '.' + share + '</p>' +
            '<p class="small muted">' + since + '. Payments, refunds and payouts are in your <a href="https://dashboard.stripe.com/" target="_blank" rel="noopener">Stripe Dashboard</a>.</p>';
        } else if (a.how === 'created' && !a.details_submitted) {
          body = '<p>Your Stripe sign-up is not finished yet. Payments switch on once it is done and Stripe has checked your details.</p>' +
            (main ? '<div class="btn-row"><button class="btn btn-primary" type="button" id="stripe-new">Finish Stripe sign-up</button></div>' : '');
        } else {
          body = '<p>Stripe is checking your account ending ' + esc(a.ending) + '. Payments switch on as soon as Stripe says it can take them. If Stripe needs anything more, it emails you.</p>';
        }
        // The card fee and sales tax, as on Teapup and Sweet Puppy Paws (2026-11-28).
        var P = C.pay || { card_fee: 0, tax_bp: 0 };
        body += '<h3>Card fee and sales tax</h3>' + (main
          ? '<form id="pay-settings" novalidate><div class="field"><label><input type="checkbox" name="card_fee"' + (P.card_fee ? ' checked' : '') + '> Add a 3% fee to credit card payments</label>' +
            '<p class="hint">Debit and prepaid cards are then not taken online, because a card fee is only allowed on credit cards. Tell Stripe in writing 30 days before you start the fee.</p></div>' +
            '<div class="field"><label for="tax-pct">Sales tax rate, in percent</label><input id="tax-pct" name="tax_percent" type="text" inputmode="decimal" value="' + esc(String(P.tax_bp / 100)) + '">' +
            '<p class="hint">Added to a payment in full and to the balance, on the price plus any card fee. Never added to a deposit. Leave it at 0 for no tax.</p></div>' +
            '<button class="btn btn-sm" type="submit">Save</button></form>'
          : '<p>' + (P.card_fee ? 'A 3% fee is added to credit card payments.' : 'No card fee is added.') + ' ' + (P.tax_bp ? 'Sales tax of ' + esc(String(P.tax_bp / 100)) + '% is added to payments in full and balances.' : 'No sales tax is added.') + '</p>');
        body += main ? '<div class="btn-row"><button class="btn btn-sm btn-danger" type="button" id="stripe-unlink">Stop taking payments here</button></div>' : '';
      }
      // Paid payments, with a balance link for each deposit that still has a balance (Amber, 2026-11-28).
      var kinds = { deposit: 'Deposit', full: 'Full price', balance: 'Balance' };
      var paid = C.payments || [];
      if (paid.length) {
        body += '<h3>Paid through Puppy Connection</h3><div class="table-wrap"><table class="list"><tbody>' + paid.map(function (p) {
          var state = p.disputed ? 'Disputed' : p.refunded ? 'Refunded' : p.balance_paid ? 'Balance paid' : '';
          return '<tr><td class="when">' + esc(day(p.paid_at)) + '</td><td>' + esc(p.puppy) + '<span class="sub">' + esc(kinds[p.kind] || 'Deposit') + (state ? ', ' + esc(state) : '') + '</span></td>' +
            '<td class="num">' + esc(money(p.amount_cents)) + '</td>' +
            '<td>' + (p.balance_cents > 0 ? '<button class="btn btn-sm" type="button" data-balance="' + esc(p.id) + '">Get balance link</button>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div><div id="balance-out"></div>';
      }
      box.innerHTML = '<h2>Take payments online</h2>' + note + body;
      box.hidden = false;
      function go(path, btn) {
        btn.disabled = true;
        api('POST', path, {}).then(function (r) { location.href = r.url; }).catch(function (err) { btn.disabled = false; showError(box, err); });
      }
      var l = $('#stripe-link'), n = $('#stripe-new'), u = $('#stripe-unlink');
      if (l) l.addEventListener('click', function () { go('/api/stripe-connect/link', l); });
      if (n) n.addEventListener('click', function () { go('/api/stripe-connect/new', n); });
      if (u) u.addEventListener('click', function () {
        if (!pcConfirm(u, 'Stop taking payments through Puppy Connection? Your Stripe account and its payments stay as they are.', { yes: 'Stop payments', danger: true })) return;
        api('POST', '/api/stripe-connect/unlink', {}).then(function () { toast('Payments stopped'); location.hash = '#/account'; accountScreen(); })
          .catch(function (err) { showError(box, err); });
      });
      var ps = $('#pay-settings');
      if (ps) ps.addEventListener('submit', function (e) {
        e.preventDefault();
        api('POST', '/api/stripe-connect/settings', { card_fee: ps.card_fee.checked, tax_percent: ps.tax_percent.value })
          .then(function () { toast('Saved'); }).catch(function (err) { showError(ps, err); });
      });
      $$('[data-balance]').forEach(function (b) {
        b.addEventListener('click', function () {
          var out = $('#balance-out');
          b.disabled = true;
          api('POST', '/api/stripe-connect/balance-link', { id: b.getAttribute('data-balance') }).then(function (r) {
            b.disabled = false;
            out.innerHTML = '<div class="field"><label for="balance-url">Balance link for ' + esc(r.puppy) + ', ' + esc(money(r.balance_cents)) + '</label>' +
              '<input id="balance-url" type="text" readonly value="' + esc(r.url) + '"></div>' +
              '<div class="btn-row"><button class="btn btn-primary btn-sm" type="button" id="balance-copy">Copy link</button></div>' +
              '<p class="small muted">Send this link to the family. It takes the balance from the puppy\'s price as it is when they pay, and getting a new link stops this one working.</p>';
            var inp = $('#balance-url');
            inp.addEventListener('focus', function () { inp.select(); });
            $('#balance-copy').addEventListener('click', function () {
              (navigator.clipboard ? navigator.clipboard.writeText(r.url) : Promise.reject()).then(function () { toast('Link copied'); })
                .catch(function () { inp.focus(); inp.select(); });
            });
          }).catch(function (err) { b.disabled = false; showError(box, err); });
        });
      });
    }).catch(function () { /* the card stays hidden */ });
  }

  function accountScreen() {
    api('GET', '/api/account').then(function (A) {
      var req = A.close_request, op = A.operator, S = A.security || {}, acc = A.access || {};
      var howAccess = acc.how === 'existing_arrangement' ? 'recorded by Puppy Connection from the arrangement you already had' : acc.how === 'breeder' ? 'by ' + esc(acc.by) : 'by Puppy Connection';
      shell(head('Account', 'How you sign in, and the choices you have about your account.') +
        (op ? '<p class="notice">You are managing this kennel as Puppy Connection. Passwords, the authenticator, people, access and closing the account stay with the breeder.</p>' : '') +
        '<section class="card"><h2>Signing in</h2><table class="kv"><tbody><tr><td>Main contact email</td><td><b>' + esc(A.email) + '</b></td></tr>' +
        '<tr><td>Signed in on</td><td>' + plural(A.sessions, 'device or browser', 'devices or browsers') + '</td></tr>' +
        (!op && A.signed_in_as && A.signed_in_as.toLowerCase() !== A.email.toLowerCase() ? '<tr><td>You signed in as</td><td><b>' + esc(A.signed_in_as) + '</b></td></tr>' : '') + '</tbody></table>' +
        '<p class="small muted">This address is private. To change it, the main contact can make another person on the kennel the main contact, or Puppy Connection can change it for you.</p></section>' +
        '<section class="card" id="stripe-card" hidden></section>' +
        (op ? '' :
          '<section class="card" id="password-card"><h2>Password</h2>' +
          (S.password_set ? '<p>You set your password on ' + esc(day(S.password_set_at)) + '. Changing it signs you out on your other devices.</p>' : '<p>You have not set a password. Set one here to sign in with your email and password as well as with Google.</p>') +
          '<form id="pw-form" class="pw-form" novalidate><input type="email" name="username" value="' + esc(A.signed_in_as || A.email) + '" autocomplete="username" hidden readonly>' +
          (S.password_set ? '<div class="field"><label for="pw-cur">Current password</label><input id="pw-cur" name="current" type="password" autocomplete="current-password" required></div>' : '') +
          '<div class="field"><label for="pw-new">New password</label><input id="pw-new" name="password" type="password" autocomplete="new-password" minlength="10" required></div>' +
          '<div class="field"><label for="pw-again">Confirm password</label><input id="pw-again" name="confirm" type="password" autocomplete="new-password" minlength="10" required></div>' +
          '<p class="hint">At least 10 characters.</p>' +
          '<button class="btn btn-primary" type="submit">' + (S.password_set ? 'Change password' : 'Set password') + '</button></form></section>' +
          '<section class="card" id="totp-card"><h2>Authenticator app <span class="muted small">(recommended)</span></h2>' +
          (S.authenticator
            ? '<p><span class="pill pill-ok">On</span> since ' + esc(day(S.authenticator_since)) + '. Signing in with your password also asks for the six numbers from the app. You have ' + plural(S.recovery_left, 'recovery code') + ' left.</p>' +
              (S.recovery_left <= 3 ? '<p class="notice small">You are running low on recovery codes. Turn the authenticator off and on again to get ten new ones.</p>' : '') +
              '<form id="totp-off" class="btn-row" novalidate><label class="sr" for="off-code">Code from the app or a recovery code</label><input id="off-code" name="code" type="text" autocomplete="one-time-code" placeholder="Code from the app" style="flex:1 1 160px">' +
              '<button class="btn btn-danger" type="submit">Turn off</button></form>'
            : '<p>An authenticator app on your phone adds a six-digit code to your password, so a stolen or guessed password alone cannot open your kennel. It takes about a minute to set up, and you get recovery codes in case you lose your phone.</p>' +
              '<div class="btn-row"><button class="btn btn-gold" id="totp-start" type="button">Set up an authenticator app</button></div>') + '</section>' +
          '<section class="card" id="access-card"><h2>Puppy Connection access</h2>' +
          '<p>Turn this on to let the Puppy Connection team open your portal and manage your profile, litters, puppies and photos for you. Every change they make is recorded under their own name, and they cannot see or change your password or authenticator. Turn it off at any time and any Puppy Connection session on your account ends straight away.</p>' +
          '<label class="check access-toggle"><input type="checkbox" id="access-on"' + (acc.on ? ' checked' : '') + '> Let Puppy Connection manage my account</label>' +
          (acc.at ? '<p class="small muted">' + (acc.on ? 'On' : 'Off') + ' since ' + esc(day(acc.at)) + ', ' + howAccess + '.</p>' : '') + '</section>') +
        // Amber via Alex, 2026-12-12 (migrations/0115). This person's own switch for the draft reminder emails.
        (A.draft_reminders ? '<section class="card" id="drafts-card"><h2>Draft reminder emails</h2>' +
          '<p>A puppy saved as a draft is not on the site until it is paid for. When one has waited a few days we email a reminder, then once a week while any draft is left. Each person on the kennel chooses for themselves.</p>' +
          '<label class="check access-toggle"><input type="checkbox" id="drafts-on"' + (A.draft_reminders.on ? ' checked' : '') + '> Email me about puppies still saved as drafts</label></section>' : '') +
        '<section class="card" id="members-card"><h2>People who can sign in</h2>' +
        '<p>Add the people who help run your kennel. Each one signs in with their own email address and password, and can do everything you can here.</p>' +
        '<ul class="member-list"><li><div><b>' + esc(A.email) + '</b><div class="small muted">Main contact</div></div></li>' +
        (A.members || []).map(function (m) {
          var acts = op ? '' : (A.is_main ? '<button class="btn btn-sm" type="button" data-make-main="' + esc(m.id) + '" aria-label="Make main contact">Make main</button>' : '') +
            '<button class="btn btn-sm btn-danger" type="button" data-remove-member="' + esc(m.id) + '" data-email="' + esc(m.email) + '">Remove</button>';
          // Alex, 2026-11-12. On a phone: the name, the email under it, then the buttons on one line.
          return '<li class="has-m"><div><b>' + esc(m.name || m.email) + '</b>' + (m.name ? ' <span class="muted">' + esc(m.email) + '</span>' : '') +
            '<div class="small muted">' + personLine(m) + '</div></div>' + mrow({ name: esc(m.name || m.email), sub: esc(m.name ? m.email : '') + (m.name ? ', ' : '') + personLine(m), acts: acts }) +
            (op ? '' : '<div class="btn-row">' + (A.is_main ? '<button class="btn btn-sm" type="button" data-make-main="' + esc(m.id) + '">Make main contact</button>' : '') +
              '<button class="btn btn-sm btn-danger" type="button" data-remove-member="' + esc(m.id) + '" data-email="' + esc(m.email) + '">Remove</button></div>') + '</li>';
        }).join('') + '</ul>' +
        (op ? '' : (A.members || []).length < (A.max_members || 5)
          ? '<form id="member-form" class="member-form" novalidate><div class="field"><label for="member-name">Name</label><input id="member-name" name="name" type="text" autocomplete="off" maxlength="120"></div>' +
            '<div class="field"><label for="member-email">Email address</label><input id="member-email" name="email" type="email" autocomplete="off" maxlength="200" required></div>' +
            '<button class="btn btn-primary" type="submit">Add person</button></form><p class="small muted">We email them a link to choose their password. It works once and lasts 7 days.</p>'
          : '<p class="small muted">A kennel can have up to ' + (A.max_members || 5) + ' extra people. Remove someone to add another.</p>') + '</section>' +
        (op ? '' :
          '<section class="card"><h2>Sign out of every device</h2><p>If a phone or computer was shared or lost, this signs everyone in your kennel out everywhere at once, including here and any Puppy Connection session. Each person can sign straight back in with their password.</p>' +
          '<div class="btn-row"><button class="btn" id="signout-all">Sign out of every device</button></div></section>' +
          '<section class="card" id="close-card"><h2>Close your account</h2>' + (req
            ? '<p class="notice">You asked Puppy Connection to close your account on ' + esc(day(req.created_at)) + '. They will be in touch before anything is removed.</p>' +
              '<div class="btn-row"><button class="btn" id="withdraw-close">I changed my mind</button></div>'
            : '<p>If you no longer want to list with Puppy Connection, ask here. Nothing is removed straight away. Puppy Connection will contact you to confirm and to sort out any listings you still have.</p>' +
              '<p class="small muted">Once your account is closed, your profile, photos, videos, documents, listings, saved moms and dads, the people on your account and your sign-ins are removed within 30 days. Records of your payments and of changes to your account are kept for the times the <a href="/privacy" target="_blank" rel="noopener">privacy policy</a> gives.</p>' +
              '<form id="close-form" novalidate><div class="field"><label for="close-reason">Anything you would like to tell us <span class="muted">(optional)</span></label><textarea id="close-reason" name="reason" style="min-height:80px"></textarea></div>' +
              '<button class="btn btn-danger" type="submit">Ask to close my account</button></form>') + '</section>') +
        '<section class="card"><h2>Your information</h2><p>Read how Puppy Connection uses and protects what you give us.</p><div class="btn-row"><a class="btn" href="/privacy" target="_blank" rel="noopener">Privacy policy</a><a class="btn" href="/terms" target="_blank" rel="noopener">Listing terms</a></div></section>', true);
      stripeCard();
      var soa = $('#signout-all');
      if (soa) soa.addEventListener('click', function () {
        if (!pcConfirm(soa, 'Sign out of every device, including this one?', { yes: 'Sign out everywhere' })) return;
        api('POST', '/auth/signout-all', {}).then(function () { state.me = null; location.hash = '#/'; render(); toast('Signed out everywhere'); });
      });
      var pf = $('#pw-form');
      if (pf) pf.addEventListener('submit', function (e) {
        e.preventDefault();
        var d = formData(pf);
        if (d.password !== d.confirm) return showError(pf, new Error('The two passwords are not the same. Type the same password in both boxes.'));
        api('PUT', '/api/account/password', { current: d.current, password: d.password }).then(function () { toast('Password saved'); accountScreen(); })
          .catch(function (err) { showError(pf, err); });
      });
      var ts = $('#totp-start');
      if (ts) ts.addEventListener('click', authenticatorDrawer);
      var toff = $('#totp-off');
      if (toff) toff.addEventListener('submit', function (e) {
        e.preventDefault();
        if (!pcConfirm(toff, 'Turn off the authenticator? Your recovery codes stop working too.', { yes: 'Turn it off', danger: true })) return;
        api('POST', '/api/account/authenticator/off', { code: $('#off-code').value }).then(function () { toast('Authenticator turned off'); accountScreen(); })
          .catch(function (err) { showError(toff, err); });
      });
      var ao = $('#access-on');
      if (ao) ao.addEventListener('change', function () {
        var on = ao.checked;
        if (!on && !pcConfirm(ao, 'Turn off Puppy Connection access? Any Puppy Connection session on your account ends straight away.', { yes: 'Turn access off', danger: true })) { ao.checked = true; return; }
        api('PUT', '/api/account/access', { on: on }).then(function () { toast(on ? 'Puppy Connection access is on' : 'Puppy Connection access is off'); accountScreen(); })
          .catch(function (err) { ao.checked = !on; showError($('#access-card'), err); });
      });
      var dr = $('#drafts-on');
      if (dr) dr.addEventListener('change', function () {
        var on = dr.checked;
        api('PUT', '/api/account/draft-reminders', { on: on }).then(function () { toast(on ? 'Draft reminders are on' : 'Draft reminders are off'); })
          .catch(function (err) { dr.checked = !on; showError($('#drafts-card'), err); });
      });
      var mf = $('#member-form');
      if (mf) mf.addEventListener('submit', function (e) {
        e.preventDefault();
        api('POST', '/api/account/members', { name: $('#member-name').value, email: $('#member-email').value })
          .then(function () { toast('Person added and invited'); accountScreen(); })
          .catch(function (err) { showError(mf, err); });
      });
      $$('[data-make-main]').forEach(function (b) {
        b.addEventListener('click', function () { makeMainDrawer((A.members || []).filter(function (m) { return m.id === b.dataset.makeMain; })[0], A); });
      });
      $$('[data-remove-member]').forEach(function (b) {
        b.addEventListener('click', function () {
          if (!pcConfirm(b, 'Remove ' + b.getAttribute('data-email') + '? They will be signed out and can no longer sign in to your kennel.', { yes: 'Remove', danger: true })) return;
          api('DELETE', '/api/account/members/' + b.getAttribute('data-remove-member')).then(function (r) {
            if (r && r.signed_out) { state.me = null; location.hash = '#/'; render(); toast('You removed yourself and are signed out'); return; }
            toast('Person removed'); accountScreen();
          }).catch(function (err) { showError($('#members-card'), err); });
        });
      });
      var cf = $('#close-form');
      if (cf) cf.addEventListener('submit', function (e) {
        e.preventDefault();
        if (!pcConfirm(cf, 'Ask Puppy Connection to close your account?', { yes: 'Ask to close', danger: true })) return;
        api('POST', '/api/account/close', { reason: $('#close-reason').value }).then(function () { toast('Request sent'); accountScreen(); })
          .catch(function (err) { showError(cf, err); });
      });
      var w = $('#withdraw-close');
      if (w) w.addEventListener('click', function () {
        api('POST', '/api/account/close/withdraw', {}).then(function () { toast('Request withdrawn'); accountScreen(); })
          .catch(function (err) { showError($('#close-card'), err); });
      });
    });
  }

  // ------------------------------------------------------------ help (plan P2.8)
  function help() {
    var me = state.me, c = state.config || {};
    var fee = money(me.fee_cents);
    var photos = me.min_photos === 1 ? 'at least one photo' : 'at least ' + me.min_photos + ' photos';
    var lasts = me.listing_days > 0 ? 'Each payment lists a puppy for ' + me.listing_days + ' days, and you can renew it near the end date.'
      : 'You pay once, and the listing stays up with no end date while you add a new photo of the puppy at least every four weeks. There is nothing to renew.';
    function q(title, body) { return '<section class="card help"><h2>' + esc(title) + '</h2>' + body + '</section>'; }
    shell(head('Help', 'Short answers to the questions breeders ask most.') +
      q('How it works, in three minutes', '<p>A short walkthrough shows each step on these screens with a sample kennel, from its mom and dad to paying to list.</p>' +
        '<button class="btn btn-sm" type="button" data-tour>Watch the walkthrough</button>') +
      q('How do I get approved?', '<p>Fill in your profile with your business name, a phone or email buyers can use, and your town and state. Then name one reference who can confirm you are a real breeder, such as your veterinarian, another respected breeder, an AKC representative or a board member of your local animal welfare council. Accept the listing terms and submit. Puppy Connection looks over every new breeder once before they can list, and emails you when your account is approved. After that your listings go live without waiting.</p><p>Until then you can still edit your profile, and the menu shows only what you can use.</p>') +
      q('How does listing work?', '<p>On Litters and puppies, press Add a puppy. Choose the litter it is in, or New litter to add one with its breed and dates, and give the puppy a price and ' + photos + '. If a litter has several puppies, use Add several on the litter to put the rest in at once, then rename each one and add its photos.</p><p>The mom and dad are optional. Press Add a mom or Add a dad beside the litter to add one without losing what you have typed, or save them at any time under Moms and dads.</p><p>A puppy stays a draft, which only you can see, until you pay to list it. The Litters and puppies screen says what each draft still needs.</p>') +
      q('What does it cost?', '<p>Listing costs ' + esc(fee) + ' per puppy. ' + esc(lasts) + '</p><p>You can pay for a whole litter in one go on the Pay to list screen. Payment is by card through Stripe, and Stripe emails your receipt. Puppy Connection never sees your card number.</p>') +
      (c.plans ? q('Should I choose a plan?', '<p>A plan lists every puppy you add for one price a month, up to its limit of puppies on the site at the same time. Starter lists up to 20 puppies for $49 a month and Plus lists up to 50 for $99 a month. With a plan you add a puppy and press List, with no checkout.</p>' +
        '<p>Count the puppies you list in a usual month. Starter costs less than single listings from 4 new puppies a month, and Plus from 7. If you list a litter or two a year, paying ' + esc(fee) + ' once per puppy usually costs less, and that stays available.</p>' +
        '<p>Only puppies still available or pending use a place, so marking a puppy placed frees its place for the next one. If every place is in use you can pay ' + esc(fee) + ' for an extra puppy or move up a plan. You can change plan, update your card or stop on the <a href="#/plan">Plan</a> screen, and the calculator there shows what each way costs for your numbers. When a plan stops, the puppies listed on it come off the site at the end of the month already paid for.</p>') : '') +
      q('How do I keep a listing on the site?', '<p>Add a new photo of the puppy at least every four weeks. A listing kept current this way stays up with no end date until you remove it. A puppy marked placed stays on the site, shown as placed, and needs no new photos. Puppies change fast, and families get in touch far more often when the photos show the puppy as it looks today. Only a new photo counts, so changing the price or saying the puppy is still available does not.</p>' +
        '<p>After four weeks with no new photo we email you that the listing goes offline in two weeks, and after five weeks that it goes offline the next week. Each email links straight to the puppy\'s photos, and the top of the portal lists every listing that needs one and by when.</p>' +
        '<p>At six weeks the listing comes off the site. Add a new photo within the next six weeks and it goes straight back, free. After twelve weeks it is removed, but everything is kept in Litters and puppies, and you can relist it for ' + esc(fee) + ' without entering it again.</p>') +
      q('What happens when a puppy goes home?', '<p>Mark it placed, either from the list or in the puppy\'s own page in the portal. It stays on the site marked as placed, so buyers can still see the litter and know that puppy is spoken for. You can mark it available again if plans change.</p><p>If you would rather take a puppy off the site entirely, open it and choose Remove puppy.</p>') +
      q('What makes a good photo?', '<p>' + esc(PHOTO_STANDARD) + '</p><p>Clear daylight photos of one puppy at a time work best, and the first photo is the one buyers see first. A puppy can have up to ' + me.max_photos + ' photos.</p><p>The portal makes each photo smaller before it uploads, so large phone photos are fine, and it removes the hidden location and camera details phones add.</p>' +
        '<p>Photos need to be at least 1,000 pixels across. Each one is checked that the puppy can be seen clearly, and if it cannot, for example because the puppy is far away, turned around or blurred, the portal says what is wrong so you can upload a better one.</p>') +
      q('How do I sign in?', '<p>Sign in with your email address and password' + (c.google ? ', or choose Continue with Google' : '') + '. If you have never set a password, or have forgotten it, press Forgot password on the sign-in screen and we email you a link to set one. The link works once and lasts an hour.</p>' +
        '<p>We recommend adding an authenticator app on the Account screen. Signing in then also asks for a six-digit code from your phone, and you get recovery codes in case you lose the phone. If you lose the phone and the codes, Puppy Connection can reset it for you.</p>' +
        '<p>You stay signed in on that device for 60 days, and each time you use the portal the 60 days start again. If you lose a phone or used a shared computer, use Sign out of every device on the Account screen.</p>') +
      q('Who can see what?', '<p>Buyers see your business name, the phone and email you give for them, your website, your town and state, and the words about your kennel. Your sign-in email and contact name stay private. The <a href="/privacy" target="_blank" rel="noopener">privacy policy</a> has the details.</p>'), true);
  }

  // ------------------------------------------------------------ router
  // Alex, 2026-12-24. Start listing and Create my breeder account on the site open the portal with
  // ?signup=1, because most breeders who press them have no account yet, and they used to land on
  // Sign in. It counts once, for whoever arrives signed out, so signing out later shows Sign in.
  var startSignup = /[?&]signup(?:[=&#]|$)/.test(location.search);
  function render() {
    closeDrawer();
    state.route = (location.hash || '#/').replace(/^#\/?/, '');
    var asSignup = startSignup && !state.me;
    startSignup = false;
    if (!state.me) {
      // Workplan A12. An emailed Add a photo link opens the puppy after sign-in, in this browser.
      if (/^litters\?photos=/.test(state.route)) { try { localStorage.setItem('pc-next', state.route); } catch (e) { /* storage off */ } }
      return renderSignIn(asSignup ? 'signup' : undefined);
    }
    var next = null;
    try { next = localStorage.getItem('pc-next'); if (next) localStorage.removeItem('pc-next'); } catch (e) { next = null; }
    if (next && !state.route) { location.replace('#/' + next); return; }
    var r = state.route.split('?')[0];
    var q = state.route.split('?')[1] || '';
    if (r === 'listings') {
      if (q.indexOf('paid=') >= 0) toast(q.indexOf('result=paid') >= 0 ? 'Payment received. Your puppies appear on the site within a few minutes.' : 'Payment received. Your listings will go live shortly.');
      location.replace('#/litters');
      return;
    }
    var allowed = drafting(state.me) && state.me.status === 'pending' ? DRAFTS_OPEN_TO : OPEN_TO[state.me.status];
    if (allowed && allowed.indexOf(r) < 0) { if (r) { location.replace('#/'); return; } }
    window.scrollTo(0, 0);
    ({ '': overview, profile: profile, litters: litters, parents: parentsView, pay: pay, plan: planScreen, payments: payments, stats: stats, account: accountScreen, help: help, 'add-kennel': addKennelScreen }[r] || overview)();
    if (state.me.walkthrough && !tourAuto) { tourAuto = true; openTour(true); }
  }

  window.addEventListener('hashchange', function () {
    api('GET', '/api/me').then(function (me) { state.me = me; render(); }).catch(function () { state.me = null; render(); });
  });

  api('GET', '/api/config').then(function (c) { state.config = c; })
    .then(function () { return fetch('/api/me', { credentials: 'same-origin' }); })
    // Workplan A27. A person on several kennels who has not picked one goes to Choose a kennel.
    .then(function (res) { if (res.status === 409) { location.replace('/choose'); return new Promise(function () {}); } return res.ok ? res.json() : null; })
    .then(function (me) { state.me = me; render(); })
    .catch(function () { state.me = null; render(); });
})();
