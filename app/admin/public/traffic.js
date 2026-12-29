/* Puppy Connection operator screens: Reports (Alex, 2026-12-29, the layout he chose from
   hs-seo-data/puppyconnection/2026-12-29-reports-redesign). Views and clicks as bars over a list,
   and What is moving. The server sends one row per page, day and source, and everything here is
   a filter over those rows, so the bars, the totals and the list always agree. */
(function () {
  'use strict';
  var A = window.pcAdmin, esc = A.esc, $ = A.$, $$ = A.$$;
  var KINDS = ['puppy', 'home', 'breed', 'breeder', 'guide', 'other'];
  var KIND_NAMES = { puppy: 'Puppy pages', home: 'Home', breed: 'Breed pages', breeder: 'Breeder pages', guide: 'Guides', other: 'Other pages' };
  var KIND_ONE = { puppy: 'Puppy', home: 'Home', breed: 'Breed', breeder: 'Breeder', guide: 'Guide', other: 'Other' };
  // The order the bars stack in, which is the order the colors in traffic.css were checked in.
  var SRCS = ['search', 'ai', 'social', 'referral', 'direct', 'paid', 'unknown'];
  var SRC_NAMES = { search: 'Search engines', ai: 'AI assistants', social: 'Social media', referral: 'Other websites', direct: 'Direct', paid: 'Paid ads', unknown: 'Not recorded' };
  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  var LISTS = [['puppies', 'Puppies'], ['breeds', 'Breeds'], ['breeders', 'Breeders'], ['pages', 'All pages']];
  var TIMES = [['7', '7 days'], ['30', '30 days'], ['all', 'Since launch'], ['custom', 'Custom']];
  var GRAINS = [['day', 'Day'], ['week', 'Week'], ['month', 'Month'], ['year', 'Year']];

  function n(x) { return Number(x || 0).toLocaleString('en-US'); }
  function count(x, w) { return n(x) + ' ' + w + (x === 1 ? '' : (w === 'search' ? 'es' : 's')); }
  function has(list, x) { return list.indexOf(x) >= 0; }
  function toggled(list, x) { return has(list, x) ? list.filter(function (y) { return y !== x; }) : list.concat([x]); }
  // One button for a whole group: Hide all while most of it shows, Show all once half or more is hidden.
  function flip(hidden, all) { return hidden.length * 2 >= all.length ? 'Show all' : 'Hide all'; }

  /* The same guard as lib/csv.js: a cell a spreadsheet would run as a formula arrives as text. */
  function csvCell(v) {
    var s = String(v == null ? '' : v);
    if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function download(name, head, rows) {
    var text = '\ufeff' + [head].concat(rows).map(function (r) { return r.map(csvCell).join(','); }).join('\r\n') + '\r\n';
    var a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    a.download = 'puppy-connection-' + name + '.csv';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 1000);
  }

  function mount(host, opts) {
    var st = { tab: opts.tab || 'traffic', range: '30', from: 0, to: 0, grain: 'day', m: 'v', by: 'kind', offK: [], offS: [],
      breed: null, breeder: null, page: null, sel: null, list: 'puppies', sort: null, dir: -1, mv: opts.show || 'breeds', ms: 'placed', mdir: -1, menu: false };
    var D = null, START = '', LAST = 0, loaded = null, asked = 0, menuFocus = null;

    // ---------------------------------------------------------------- days, as numbers from launch day
    function dt(i) { return new Date(Date.parse(START) + i * 86400000); }
    function iso(i) { return dt(i).toISOString().slice(0, 10); }
    function no(s) { return Math.round((Date.parse(s) - Date.parse(START)) / 86400000); }
    function short(i) { var d = dt(i); return MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate(); }
    function span(a, b) {
      var ya = dt(a).getUTCFullYear(), yb = dt(b).getUTCFullYear();
      return a === b ? short(a) + ', ' + ya : short(a) + (ya === yb ? '' : ', ' + ya) + ' to ' + short(b) + ', ' + yb;
    }
    function buckets() {
      var out = [], d = st.from, e, t;
      while (d <= st.to) {
        t = dt(d);
        if (st.grain === 'day') e = d;
        else if (st.grain === 'week') e = d + 6 - (t.getUTCDay() + 6) % 7;
        else if (st.grain === 'month') e = no(new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth() + 1, 0)).toISOString().slice(0, 10));
        else e = no(t.getUTCFullYear() + '-12-31');
        e = Math.min(e, st.to);
        out.push({ a: d, z: e, label: st.grain === 'month' ? MONTHS[t.getUTCMonth()] + ' ' + t.getUTCFullYear() : st.grain === 'year' ? String(t.getUTCFullYear()) : short(d) });
        d = e + 1;
      }
      return out;
    }
    function setRange(v) {
      st.range = v; st.sel = null;
      if (v !== 'custom') { st.to = LAST; st.from = v === 'all' ? 0 : Math.max(0, LAST + 1 - Number(v)); }
    }

    // ---------------------------------------------------------------- loading
    function toData(x) {
      D = x; START = x.start; LAST = no(x.today);
      D.src = x.sources;
      loaded = [no(x.from), no(x.to)];
    }
    /* Loads the days on screen and the same length before them, for the comparison, unless they are here already. */
    function ready(then) {
      var a = Math.max(0, st.from - (st.to - st.from + 1));
      if (loaded && a >= loaded[0] && st.to <= loaded[1]) { then(); return; }
      var ask = ++asked;
      host.classList.add('rp-busy');
      A.api('GET', '/api/reports/activity?from=' + iso(a) + '&to=' + iso(LAST)).then(function (x) {
        if (ask !== asked || !document.body.contains(host)) return;
        // Page numbers change with each load, so the chosen page is found again by its address.
        var p = st.page === null ? null : D.pages[st.page];
        toData(x);
        if (p) { st.page = null; D.pages.forEach(function (q, i) { if (q.k === p.k && q.n === p.n && q.u === p.u && q.e === p.e) st.page = i; }); }
        host.classList.remove('rp-busy'); then();
      }).catch(function () {
        if (ask !== asked) return;
        host.classList.remove('rp-busy'); A.toast('Those days could not be loaded. Try again.');
      });
    }

    // ---------------------------------------------------------------- filtering
    /* A list leaves out the choice it makes itself, so choosing one puppy keeps every puppy listed. */
    function base(r, skip) {
      var p = D.pages[r[0]];
      return (skip === 'breeds' || st.breed === null || p.b === st.breed) && (skip === 'breeders' || st.breeder === null || p.e === st.breeder) &&
        (skip || st.page === null || r[0] === st.page);
    }
    function shown(r) { return !has(st.offK, D.pages[r[0]].k) && !has(st.offS, D.src[r[2]]); }
    function filtered() { return st.breed !== null || st.breeder !== null || st.page !== null || st.offK.length || st.offS.length; }
    function total(a, z) {
      var t = [0, 0];
      D.rows.forEach(function (r) { if (r[1] >= a && r[1] <= z && base(r) && shown(r)) { t[0] += r[3]; t[1] += r[4]; } });
      return t;
    }
    function subject() {
      if (st.page !== null) { var p = D.pages[st.page]; return p.n + (p.k === 'puppy' && p.b !== null ? ', ' + D.breeds[p.b] : ''); }
      return [st.breed === null ? '' : D.breeds[st.breed], st.breeder === null ? '' : D.breeders[st.breeder]].filter(Boolean).join(' from ') || 'Every page';
    }
    function clearAll() { st.breed = st.breeder = st.page = st.sel = null; st.offK = []; st.offS = []; st.by = 'kind'; st.menu = false; }

    // ---------------------------------------------------------------- the row of controls
    function select(id, label, cur, items, lab) {
      return '<label class="rp-l">' + (lab ? '<span class="rp-lab">' + label + '</span>' : '') + '<select id="' + id + '"' + (lab ? '' : ' aria-label="' + label + '"') + (!lab && cur !== '' ? ' class="set"' : '') + '>' +
        items.map(function (x) { return '<option value="' + x[0] + '"' + (String(x[0]) === String(cur) ? ' selected' : '') + '>' + esc(x[1]) + '</option>'; }).join('') + '</select></label>';
    }
    function group(attr, cur, items, label) {
      return '<span class="rp-seg" role="group" aria-label="' + label + '">' + items.map(function (x) {
        return '<button type="button" data-' + attr + '="' + x[0] + '" aria-pressed="' + (x[0] === cur) + '">' + esc(x[1]) + '</button>';
      }).join('') + '</span>';
    }
    /* The breeds or breeders that have a page counted in what is loaded, by name. */
    function choices(key, names, all) {
      var seen = {};
      D.pages.forEach(function (p) { if (p[key] !== null) seen[p[key]] = 1; });
      return [['', all]].concat(Object.keys(seen).map(Number).sort(function (a, b) { return names[a].localeCompare(names[b]); }).map(function (i) { return [i, names[i]]; }));
    }
    function srcLabel() {
      var on = SRCS.filter(function (s) { return !has(st.offS, s); });
      return !st.offS.length ? 'From anywhere' : !on.length ? 'No sources' : on.length === 1 ? SRC_NAMES[on[0]] : on.length + ' sources';
    }
    function sourceMenu() {
      return '<span class="rp-menu"><button type="button" id="rp-src" class="rp-pick' + (st.offS.length ? ' set' : '') + '" aria-haspopup="true" aria-expanded="' + st.menu + '">' + srcLabel() + '</button>' +
        '<span class="rp-pop" id="rp-pop" role="group" aria-label="Where visitors came from"' + (st.menu ? '' : ' hidden') + '>' + SRCS.map(function (s) {
          return '<label><input type="checkbox" value="' + s + '"' + (has(st.offS, s) ? '' : ' checked') + '><i class="rp-sw" style="background:var(--rs-' + s + ')"></i>' + SRC_NAMES[s] + '</label>';
        }).join('') + '<button type="button" class="rp-btn" id="rp-sall">' + flip(st.offS, SRCS) + '</button></span></span>';
    }
    /* Choosing sources colors the bars by source, so the ones chosen show as layers. */
    function setSources(off) { st.offS = off; st.by = off.length ? 'src' : 'kind'; }
    function bar() {
      var t = st.tab === 'traffic', el = $('.rp-bar', host);
      el.innerHTML = select('rp-time', 'Time', st.range, TIMES, true) +
        (st.range === 'custom' ? '<span class="rp-dates"><input type="date" id="rp-from" aria-label="From" value="' + iso(st.from) + '" min="' + START + '" max="' + iso(LAST) + '"> to <input type="date" id="rp-to" aria-label="To" value="' + iso(st.to) + '" min="' + START + '" max="' + iso(LAST) + '"></span>' : '') +
        (t ? select('rp-by', 'By', st.grain, GRAINS, true) + group('m', st.m, [['v', 'Views'], ['c', 'Clicks']], 'Measure') +
          select('rp-breed', 'Breed', st.breed === null ? '' : st.breed, choices('b', D.breeds, 'Every breed')) +
          select('rp-breeder', 'Breeder', st.breeder === null ? '' : st.breeder, choices('e', D.breeders, 'Every breeder')) + sourceMenu() +
          (filtered() ? '<button type="button" class="rp-btn" id="rp-clear">Clear all</button>' : '') : '');
      var on = function (id, f) { var e = $('#' + id, el); if (e) e.addEventListener('change', function () { f(e.value); go(); var again = $('#' + id, host); if (again) again.focus(); }); };
      on('rp-time', setRange);
      on('rp-by', function (v) { st.grain = v; st.sel = null; });
      on('rp-breed', function (v) { st.breed = v === '' ? null : Number(v); st.page = null; });
      on('rp-breeder', function (v) { st.breeder = v === '' ? null : Number(v); st.page = null; });
      on('rp-from', function (v) { if (v) st.from = Math.max(0, Math.min(no(v), st.to)); st.sel = null; });
      on('rp-to', function (v) { if (v) st.to = Math.min(LAST, Math.max(no(v), st.from)); st.sel = null; });
      $$('[data-m]', el).forEach(function (b) { b.addEventListener('click', function () { st.m = b.dataset.m; st.sort = null; go(); }); });
      var c = $('#rp-clear', el); if (c) c.addEventListener('click', function () { clearAll(); go(); });
      var s = $('#rp-src', el);
      if (!s) return;
      s.addEventListener('click', function () { st.menu = !st.menu; s.setAttribute('aria-expanded', String(st.menu)); $('#rp-pop', el).hidden = !st.menu; });
      $$('#rp-pop input', el).forEach(function (x) { x.addEventListener('change', function () { menuFocus = '#rp-pop input[value="' + x.value + '"]'; setSources(toggled(st.offS, x.value)); go(); }); });
      $('#rp-sall', el).addEventListener('click', function () { menuFocus = '#rp-sall'; setSources(flip(st.offS, SRCS) === 'Show all' ? [] : SRCS.slice()); go(); });
      if (menuFocus) { var f = $(menuFocus, el); menuFocus = null; if (f) f.focus(); }
    }
    function closeMenu(back) {
      if (!st.menu) return;
      st.menu = false;
      var s = $('#rp-src', host), p = $('#rp-pop', host);
      if (p) p.hidden = true;
      if (s) { s.setAttribute('aria-expanded', 'false'); if (back) s.focus(); }
    }

    // ---------------------------------------------------------------- the chart
    function series() {
      return st.by === 'src' ? { keys: SRCS, names: SRC_NAMES, css: '--rs-', off: st.offS, of: function (r) { return D.src[r[2]]; }, other: function (r) { return !has(st.offK, D.pages[r[0]].k); } }
        : { keys: KINDS, names: KIND_NAMES, css: '--rk-', off: st.offK, of: function (r) { return D.pages[r[0]].k; }, other: function (r) { return !has(st.offS, D.src[r[2]]); } };
    }
    function draw() {
      var S = series(), B = buckets(), mi = st.m === 'v' ? 3 : 4, word = st.m === 'v' ? 'views' : 'clicks', by = B.map(function () { return {}; }), all = {};
      var at = [];
      B.forEach(function (b, i) { for (var d = b.a; d <= b.z; d++) at[d] = i; });
      D.rows.forEach(function (r) {
        if (r[1] < st.from || r[1] > st.to || !base(r) || !S.other(r)) return;
        var k = S.of(r); all[k] = (all[k] || 0) + r[mi];
        if (has(S.off, k)) return;
        var x = by[at[r[1]]]; x[k] = (x[k] || 0) + r[mi];
      });
      var tot = by.map(function (x) { return S.keys.reduce(function (s, k) { return s + (x[k] || 0); }, 0); });
      var peak = Math.max.apply(null, tot.concat([1])), step = 1, tens = 1;
      while (peak / step > 4) { step = [2, 5, 10].map(function (f) { return f * tens; }).filter(function (v) { return v > step; })[0]; if (step === tens * 10) tens *= 10; }
      var max = step * Math.max(1, Math.ceil(peak / step));
      var P = $('.rp-plot', host), W = Math.max(280, P.clientWidth), H = 172, L = 40, bot = 22, top = 16, ih = H - bot - top, slot = (W - L) / B.length, bw = Math.max(2, Math.min(44, slot * 0.7)), s = '';
      for (var g = 0; g <= max; g += step) {
        var gy = top + ih - ih * g / max;
        s += '<line x1="' + L + '" x2="' + W + '" y1="' + gy + '" y2="' + gy + '" class="rp-grid"/><text x="' + (L - 6) + '" y="' + (gy + 4) + '" text-anchor="end" class="rp-ax">' + n(g) + '</text>';
      }
      var every = Math.max(1, Math.ceil((st.grain === 'month' ? 62 : 52) / slot));
      B.forEach(function (b, i) {
        var x = L + slot * i + (slot - bw) / 2, y = top + ih;
        s += '<g' + (st.sel !== null && st.sel !== i ? ' class="dim"' : '') + '>';
        S.keys.forEach(function (k) {
          var v = by[i][k]; if (!v) return;
          var h = ih * v / max; y -= h;
          s += '<rect x="' + x + '" y="' + y + '" width="' + bw + '" height="' + Math.max(1, h - 1.5) + '" fill="var(' + S.css + k + ')"/>';
        });
        if (tot[i] && slot > 26) s += '<text x="' + (x + bw / 2) + '" y="' + (y - 4) + '" text-anchor="middle" class="rp-ax">' + n(tot[i]) + '</text>';
        if (i % every === 0) s += '<text x="' + (x + bw / 2) + '" y="' + (H - 6) + '" text-anchor="middle" class="rp-ax">' + b.label + '</text>';
        s += '</g><rect class="rp-hit" data-i="' + i + '" x="' + (L + slot * i) + '" y="0" width="' + slot + '" height="' + (H - bot) + '" tabindex="0" role="button" aria-pressed="' + (st.sel === i) + '" aria-label="' + span(b.a, b.z) + ', ' + n(tot[i]) + ' ' + word + '"/>';
      });
      P.innerHTML = '<svg height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">' + s + '</svg><div class="rp-tip" hidden></div>';
      var tip = $('.rp-tip', P);
      $$('.rp-hit', P).forEach(function (e) {
        var i = Number(e.dataset.i);
        var pick = function (key) { st.sel = st.sel === i ? null : i; traffic(); if (key) $('.rp-hit[data-i="' + i + '"]', host).focus(); };
        var hide = function () { tip.hidden = true; };
        var show = function () {
          tip.innerHTML = '<div>' + span(B[i].a, B[i].z) + '<b>' + n(tot[i]) + '</b></div>' + S.keys.filter(function (k) { return by[i][k]; }).map(function (k) {
            return '<div><i class="rp-sw" style="background:var(' + S.css + k + ')"></i>' + S.names[k] + '<b>' + n(by[i][k]) + '</b></div>';
          }).join('');
          tip.hidden = false;
          var right = i > B.length / 2, mid = L + slot * (i + 0.5);
          tip.style.left = Math.max(0, Math.min(W - tip.offsetWidth, right ? mid - slot / 2 - tip.offsetWidth : mid + slot / 2)) + 'px';
        };
        e.addEventListener('click', function () { pick(false); });
        e.addEventListener('keydown', function (v) { if (v.key === 'Enter' || v.key === ' ') { v.preventDefault(); pick(true); } });
        e.addEventListener('mouseenter', show); e.addEventListener('focus', show); e.addEventListener('mouseleave', hide); e.addEventListener('blur', hide);
      });
      // The totals, against the same length of time before when all of it was counted.
      var a = st.sel === null ? st.from : B[st.sel].a, z = st.sel === null ? st.to : B[st.sel].z, now = total(a, z), len = z - a + 1, prev = a - len >= 0 ? total(a - len, a - 1) : null;
      var chg = function (i) {
        if (!prev || prev[i] < 10) return '';
        var c = Math.round((now[i] - prev[i]) / prev[i] * 100);
        return ' <span class="' + (c < 0 ? 'rp-down' : 'rp-up') + '">' + (c > 0 ? '+' : '') + c + '%</span>';
      };
      $('.rp-when', host).innerHTML = span(a, z) + (prev && (chg(0) || chg(1)) ? ', compared with the ' + (len === 1 ? 'day' : len + ' days') + ' before' : '') + (st.sel === null ? '' : ' <button type="button" class="rp-lk" id="rp-un">Show the whole chart</button>');
      var un = $('#rp-un', host); if (un) un.addEventListener('click', function () { st.sel = null; traffic(); });
      $('.rp-nums', host).innerHTML = '<div><b>' + n(now[0]) + '</b><span>views' + chg(0) + '</span></div><div><b>' + n(now[1]) + '</b><span>clicks to breeders' + chg(1) + '</span></div>';
      legend(S, all);
    }
    var lastKey = { k: '', t: 0 };
    function legend(S, all) {
      var L = $('.rp-leg', host);
      L.innerHTML = group('by', st.by, [['kind', 'By page'], ['src', 'By source']], 'Color the bars') + S.keys.map(function (k) {
        return '<button type="button" class="rp-key" data-k="' + k + '" aria-pressed="' + !has(S.off, k) + '"><i class="rp-sw" style="background:var(' + S.css + k + ')"></i>' + S.names[k] + ' <span class="muted">' + n(all[k]) + '</span></button>';
      }).join('') + '<button type="button" class="rp-btn" id="rp-flip">' + flip(S.off, S.keys) + '</button>';
      var put = function (off) { if (st.by === 'src') st.offS = off; else st.offK = off; };
      $$('[data-by]', L).forEach(function (b) { b.addEventListener('click', function () { st.by = b.dataset.by; go(); }); });
      $('#rp-flip', L).addEventListener('click', function () { put(flip(S.off, S.keys) === 'Show all' ? [] : S.keys.slice()); go(); $('#rp-flip', host).focus(); });
      $$('[data-k]', L).forEach(function (b) {
        var k = b.dataset.k;
        // Each click counts at once, so several in a row all land. A second click on the same button shows that one alone.
        b.addEventListener('click', function () {
          var again = lastKey.k === k && Date.now() - lastKey.t < 350;
          lastKey = { k: again ? '' : k, t: Date.now() };
          put(again ? S.keys.filter(function (x) { return x !== k; }) : toggled(S.off, k));
          go();
          var x = $('.rp-key[data-k="' + k + '"]', host); if (x) x.focus();
        });
      });
    }

    // ---------------------------------------------------------------- the list under it
    function mark(on, dir) { return on ? (dir < 0 ? ' \u25BC' : ' \u25B2') : ''; }
    function sorted(R, key, dir) {
      return R.sort(function (x, y) { return (typeof x[key] === 'string' ? x[key].localeCompare(y[key]) * -dir : (x[key] - y[key]) * dir) || y.v - x.v || x.n.localeCompare(y.n); });
    }
    function name(list, i) { return i === null ? '' : list[i]; }
    function list() {
      var B = buckets(), a = st.sel === null ? st.from : B[st.sel].a, z = st.sel === null ? st.to : B[st.sel].z, T = st.list, groups = {}, R, C, box = $('#rp-list', host);
      D.rows.forEach(function (r) {
        if (r[1] < a || r[1] > z || !base(r, T) || !shown(r)) return;
        var p = D.pages[r[0]], k = T === 'breeds' ? p.b : T === 'breeders' ? p.e : T === 'puppies' && p.k !== 'puppy' ? null : r[0];
        if (k === null) return;
        var g = groups[k] || (groups[k] = { id: Number(k), v: 0, c: 0 }); g.v += r[3]; g.c += r[4];
      });
      R = Object.keys(groups).map(function (k) { return groups[k]; });
      if (T === 'puppies' || T === 'pages') {
        R.forEach(function (g) { var p = D.pages[g.id]; g.n = p.n; g.b = name(D.breeds, p.b); g.e = name(D.breeders, p.e); g.s = p.s; g.k = KIND_ONE[p.k]; g.u = p.u; });
        C = [['n', T === 'pages' ? 'Page' : 'Puppy'], ['b', 'Breed'], ['e', 'Breeder'], T === 'pages' ? ['k', 'Kind'] : ['s', 'Status']];
      } else {
        var i = T === 'breeds' ? 0 : 1;
        R.forEach(function (g) {
          g.n = name(T === 'breeds' ? D.breeds : D.breeders, g.id); g.live = 0; g.pl = 0;
          D.pups.forEach(function (p) { if (p[i] === g.id) { g.live += p[2]; if (p[3] !== null && p[3] >= a && p[3] <= z) g.pl++; } });
        });
        C = [['n', T === 'breeds' ? 'Breed' : 'Breeder']];
      }
      C = C.concat([['v', 'Views', 1], ['c', 'Clicks', 1]], T === 'breeds' || T === 'breeders' ? [['live', 'For sale now', 1], ['pl', 'Placed', 1]] : []);
      var so = C.some(function (c) { return c[0] === st.sort; }) ? st.sort : st.m;
      sorted(R, so, st.dir);
      var picked = T === 'breeds' ? st.breed : T === 'breeders' ? st.breeder : st.page;
      var chips = [['page', st.page === null ? '' : D.pages[st.page].n], ['breed', name(D.breeds, st.breed)], ['breeder', name(D.breeders, st.breeder)]].filter(function (x) { return x[1]; });
      var site = D.site ? D.site.replace(/\/$/, '') + '/' : null;
      var none = st.offK.length === KINDS.length ? 'Every kind of page is hidden. Choose one under the chart.' : st.offS.length === SRCS.length ? 'Every source is hidden. Choose one to see what it brought.'
        : T === 'puppies' && has(st.offK, 'puppy') ? 'Puppy pages are hidden in the chart.' : 'Nothing was counted here in this period.';
      box.innerHTML = '<div class="rp-lh">' + group('l', T, LISTS, 'List') + chips.map(function (x) {
          return '<button type="button" class="rp-chip" data-x="' + x[0] + '" aria-label="Clear ' + esc(x[1]) + '">' + esc(x[1]) + ' \u00D7</button>';
        }).join('') + '<span class="rp-grow"></span><span class="muted small">' + n(R.length) + ' in ' + span(a, z) + '</span><button type="button" class="rp-btn" id="rp-csv"' + (R.length ? '' : ' disabled') + '>Download CSV</button></div>' +
        (R.length ? '<div class="rp-scroll" tabindex="0" role="region" aria-label="List"><table class="rp-t"><thead><tr>' + C.map(function (c) {
          return '<th class="' + cls(c) + '"><button type="button" data-so="' + c[0] + '">' + c[1] + mark(so === c[0], st.dir) + '</button></th>';
        }).join('') + '</tr></thead><tbody>' + R.map(function (r) {
          return '<tr' + (r.id === picked ? ' class="on"' : '') + '>' + C.map(function (c) {
            var v = c[2] ? n(r[c[0]]) : esc(r[c[0]]);
            if (c[0] === 'n') v = '<button type="button" class="rp-lk" data-id="' + r.id + '" title="' + v + '">' + v + '</button>' + (site && r.u ? ' <a class="rp-go" href="' + esc(site + (r.u === 'index' ? '' : r.u + '.html')) + '" target="_blank" rel="noopener" aria-label="Open the page for ' + v + '">\u2197</a>' : '');
            return '<td class="' + cls(c) + '">' + v + '</td>';
          }).join('') + '</tr>';
        }).join('') + '</tbody></table></div>' : '<p class="muted">' + none + '</p>');
      $$('[data-l]', box).forEach(function (b) { b.addEventListener('click', function () { st.list = b.dataset.l; st.sort = null; st.dir = -1; list(); }); });
      $$('[data-so]', box).forEach(function (b) { b.addEventListener('click', function () { st.dir = so === b.dataset.so ? -st.dir : -1; st.sort = b.dataset.so; list(); }); });
      $$('[data-id]', box).forEach(function (b) {
        b.addEventListener('click', function () {
          var id = Number(b.dataset.id), y = $('.rp-scroll', box).scrollTop;
          if (T === 'breeds') { st.breed = st.breed === id ? null : id; st.page = null; } else if (T === 'breeders') { st.breeder = st.breeder === id ? null : id; st.page = null; } else st.page = st.page === id ? null : id;
          go();
          var s = $('#rp-list .rp-scroll', host); if (s) s.scrollTop = y;
          var again = $('#rp-list [data-id="' + id + '"]', host); if (again) again.focus({ preventScroll: true });
        });
      });
      $$('[data-x]', box).forEach(function (b) { b.addEventListener('click', function () { st[b.dataset.x] = null; go(); }); });
      $('#rp-csv', box).addEventListener('click', function () {
        download(T + '-' + iso(a) + '-to-' + iso(z), C.map(function (c) { return c[1]; }), R.map(function (r) { return C.map(function (c) { return r[c[0]]; }); }));
      });
      fit(box);
    }
    function cls(c) { return c[2] ? 'num' : c[0] === 's' || c[0] === 'k' || c[0] === 'e' ? 'rp-hs' : ''; }
    /* The list fills the window under the chart and scrolls inside itself, so the screen stays one page. */
    function fit(box) {
      if (!box) return;
      if (window.innerWidth < 860) { box.style.height = '70vh'; return; }
      // Drawn tall first, so what sits under the list can be measured and left room for.
      var y = window.pageYOffset;
      box.style.height = '3000px';
      var r = box.getBoundingClientRect(), under = document.documentElement.scrollHeight - (r.bottom + window.pageYOffset);
      box.style.height = Math.max(240, window.innerHeight - (r.top + window.pageYOffset) - under) + 'px';
      window.scrollTo(0, y);
    }

    function traffic() {
      var p = $('#rp-main', host);
      p.innerHTML = '<section class="rp-card"><div class="rp-top"><div><h2>' + esc(subject()) + '</h2><div class="rp-when"></div></div><div class="rp-nums"></div></div><div class="rp-plot"></div><div class="rp-leg"></div></section><section class="rp-card rp-fit" id="rp-list"></section>';
      draw(); list();
    }

    // ---------------------------------------------------------------- what is moving
    function movingRows(kind) {
      var a = st.from, z = st.to, g = {};
      if (kind === 'puppies') {
        D.rows.forEach(function (r) {
          var p = D.pages[r[0]];
          if (p.k !== 'puppy' || p.s !== 'For sale' || r[1] < a || r[1] > z) return;
          var o = g[r[0]] || (g[r[0]] = { id: r[0], n: p.n, b: name(D.breeds, p.b), e: name(D.breeders, p.e), v: 0, c: 0 }); o.v += r[3]; o.c += r[4];
        });
      } else {
        var key = kind === 'breeds' ? 'b' : 'e', names = kind === 'breeds' ? D.breeds : D.breeders;
        var of = function (id) { return g[id] || (g[id] = { id: id, n: names[id], v: 0, c: 0, live: 0, placed: 0, se: 0 }); };
        D.rows.forEach(function (r) { var id = D.pages[r[0]][key]; if (id !== null && r[1] >= a && r[1] <= z) { var o = of(id); o.v += r[3]; o.c += r[4]; } });
        D.pups.forEach(function (p) { var id = p[key === 'b' ? 0 : 1]; if (id === null) return; if (p[2]) of(id).live++; if (p[3] !== null && p[3] >= a && p[3] <= z) of(id).placed++; });
        if (key === 'b') D.searches.forEach(function (s) { if (s[0] !== null && s[1] >= a && s[1] <= z) of(s[0]).se += s[2]; });
      }
      return Object.keys(g).map(function (k) { return g[k]; }).filter(function (o) { return o.live || o.placed || o.v || o.se; });
    }
    function best(R, title, keep, rank, say) {
      var top = R.filter(keep).sort(function (x, y) { return rank(y) - rank(x) || x.n.localeCompare(y.n); }).slice(0, 5);
      return '<section class="rp-card"><h3>' + title + '</h3><ul>' + (top.map(function (r) { return '<li><span>' + esc(r.n) + (r.b ? ' <span class="muted">' + esc(r.b) + '</span>' : '') + '</span><span>' + say(r) + '</span></li>'; }).join('') || '<li><span class="muted">None in this period</span></li>') + '</ul></section>';
    }
    function moving() {
      var k = st.mv, R = movingRows(k), C, cards;
      var placed = function () { return best(R, 'Placing the most puppies', function (r) { return r.placed; }, function (r) { return r.placed; }, function (r) { return r.placed + ' placed'; }); };
      var clicks = function (t) { return best(R, t, function (r) { return r.c; }, function (r) { return r.c; }, function (r) { return count(r.c, 'click'); }); };
      if (k === 'breeds') {
        C = [['n', 'Breed'], ['placed', 'Placed', 1], ['live', 'For sale now', 1], ['se', 'Searched for', 1], ['v', 'Views', 1], ['c', 'Clicks', 1]];
        cards = placed() + best(R, 'Wanted, with 3 or fewer for sale', function (r) { return r.live <= 3 && r.se; }, function (r) { return r.se - r.live / 10; }, function (r) { return count(r.se, 'search') + ', ' + r.live + ' for sale'; }) +
          best(R, '5 or more for sale, fewest views each', function (r) { return r.live >= 5; }, function (r) { return -r.v / r.live; }, function (r) { return r.live + ' for sale, ' + count(r.v, 'view'); });
      } else if (k === 'breeders') {
        C = [['n', 'Breeder'], ['placed', 'Placed', 1], ['live', 'For sale now', 1], ['v', 'Views', 1], ['c', 'Clicks', 1]];
        cards = placed() + clicks('Most clicks from families') + best(R, 'For sale, with no clicks yet', function (r) { return r.live && !r.c; }, function (r) { return r.live; }, function (r) { return r.live + ' for sale, ' + count(r.v, 'view'); });
      } else {
        C = [['n', 'Puppy'], ['b', 'Breed'], ['e', 'Breeder'], ['v', 'Views', 1], ['c', 'Clicks', 1]];
        cards = best(R, 'Most viewed', function (r) { return r.v; }, function (r) { return r.v; }, function (r) { return count(r.v, 'view'); }) + clicks('Most clicks to the breeder') +
          best(R, 'Viewed often, no clicks', function (r) { return !r.c && r.v; }, function (r) { return r.v; }, function (r) { return count(r.v, 'view'); });
      }
      var so = C.some(function (c) { return c[0] === st.ms; }) ? st.ms : 'v';
      sorted(R, so, st.mdir);
      $('#rp-main', host).innerHTML = '<div class="rp-lh">' + group('mv', k, [['breeds', 'Breeds'], ['breeders', 'Breeders'], ['puppies', 'Puppies for sale']], 'Show') + '<span class="muted small">' + span(st.from, st.to) + '. Placed means the breeder marked the puppy adopted.</span><span class="rp-grow"></span><button type="button" class="rp-btn" id="rp-csv">Download CSV</button></div>' +
        '<div class="rp-three">' + cards + '</div><section class="rp-card rp-fit" id="rp-list"><div class="rp-scroll" tabindex="0" role="region" aria-label="List"><table class="rp-t"><thead><tr>' + C.map(function (c) {
          return '<th class="' + cls(c) + '"><button type="button" data-ms="' + c[0] + '">' + c[1] + mark(so === c[0], st.mdir) + '</button></th>';
        }).join('') + '</tr></thead><tbody>' + R.map(function (r) {
          return '<tr>' + C.map(function (c) {
            var v = c[2] ? n(r[c[0]]) : esc(r[c[0]]);
            return '<td class="' + cls(c) + '">' + (c[0] === 'n' ? '<button type="button" class="rp-lk" data-go="' + r.id + '" title="See the views and clicks for ' + v + '">' + v + '</button>' : v) + '</td>';
          }).join('') + '</tr>';
        }).join('') + '</tbody></table></div></section>';
      $$('[data-mv]', host).forEach(function (b) { b.addEventListener('click', function () { st.mv = b.dataset.mv; moving(); }); });
      $$('[data-ms]', host).forEach(function (b) { b.addEventListener('click', function () { st.mdir = so === b.dataset.ms ? -st.mdir : -1; st.ms = b.dataset.ms; moving(); }); });
      $$('[data-go]', host).forEach(function (b) {
        b.addEventListener('click', function () {
          clearAll(); st[k === 'breeds' ? 'breed' : k === 'breeders' ? 'breeder' : 'page'] = Number(b.dataset.go);
          st.list = 'puppies'; st.sort = null; opts.open('traffic');
        });
      });
      $('#rp-csv', host).addEventListener('click', function () {
        download('moving-' + k + '-' + iso(st.from) + '-to-' + iso(st.to), C.map(function (c) { return c[1]; }), R.map(function (r) { return C.map(function (c) { return r[c[0]]; }); }));
      });
      fit($('#rp-list', host));
    }

    // ---------------------------------------------------------------- putting it on the screen
    function go() {
      ready(function () {
        bar();
        $('.rp-note', host).hidden = st.tab !== 'traffic';
        if (st.tab === 'traffic') traffic();
        else if (st.tab === 'moving') moving();
        else opts.money($('#rp-main', host), st.range === 'all' ? null : { from: iso(st.from), to: iso(st.to) });
      });
    }
    host.innerHTML = '<div class="rp-bar"></div><div id="rp-main"><p class="muted small">Loading.</p></div><details class="hint rp-note" hidden><summary>How these are counted</summary><p></p></details>';
    // The first load asks for 60 days, which is the 30 on screen and the 30 before them.
    var first = new Date(Date.now() - 59 * 86400000).toISOString().slice(0, 10);
    A.api('GET', '/api/reports/activity?from=' + first).then(function (x) {
      if (!document.body.contains(host)) return;
      toData(x); setRange('30');
      $('.rp-note p', host).textContent = 'Days are UTC. A click is a tap through to the breeder, and one family can tap more than once. Where visitors came from is estimated from Google Analytics through ' + span(no(x.sources_estimated_to), no(x.sources_estimated_to)) + ' and counted by the site after that. Staff and breeder visits may be in the counts before December 21, 2026.';
      go();
    }).catch(function () { var p = $('#rp-main', host); if (p) p.innerHTML = '<p class="muted small">The counts could not be loaded. Reload the page to try again.</p>'; });

    var t;
    function size() { clearTimeout(t); t = setTimeout(function () { if (!live()) return; if (D && st.tab === 'traffic') traffic(); else if (D && st.tab === 'moving') fit($('#rp-list', host)); }, 150); }
    function away(e) { if (live() && st.menu && !e.target.closest('.rp-menu')) closeMenu(false); }
    function key(e) { if (live() && e.key === 'Escape') closeMenu(true); }
    /* The screen is drawn again on every visit, so an old one takes its listeners with it. */
    function live() {
      if (document.body.contains(host)) return true;
      window.removeEventListener('resize', size); document.removeEventListener('click', away); document.removeEventListener('keydown', key);
      return false;
    }
    window.addEventListener('resize', size); document.addEventListener('click', away); document.addEventListener('keydown', key);
    return { tab: function (x) { st.tab = x; st.menu = false; if (D) go(); } };
  }

  window.pcTraffic = { mount: mount };
})();
