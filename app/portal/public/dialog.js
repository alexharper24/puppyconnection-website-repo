/* The confirmation dialog both apps use in place of the browser's own confirm() box (Alex,
   2026-11-01: "they're like generic browser pop-up windows"). Copied to the admin by
   app/dev/setup.mjs, the same way as combo.js.

   pcAsk(message, opts) shows the dialog and resolves true or false.
   pcConfirm(el, message, opts) is for code that used `if (!confirm(...)) return;` inside a click,
   change or submit handler. The first time it shows the dialog and returns false. When the
   person confirms, it replays the click (or the form submit) on `el`, and on that replay it
   returns true, so the handler runs on unchanged.

   opts.yes is the confirm button's label (default Continue), opts.no the cancel label (default
   Cancel), and opts.danger marks an action that removes or turns something off.

   pcChoose(message, choices, opts) shows one button per [value, label] in choices beside Cancel and
   resolves the chosen value, or null on Cancel (listing without payment, Alex 2026-11-07).
   pcSaveAsking(send) saves and shows any question the server asks first. See the function. */
(function () {
  'use strict';

  function pcAsk(message, opts) {
    opts = opts || {};
    return new Promise(function (resolve) {
      var dlg = document.createElement('dialog');
      dlg.className = 'pc-dialog';
      dlg.setAttribute('aria-labelledby', 'pc-dialog-text');
      var form = document.createElement('form');
      form.method = 'dialog';
      var p = document.createElement('p');
      p.id = 'pc-dialog-text';
      p.textContent = message;
      var row = document.createElement('div');
      row.className = 'pc-dialog-actions';
      var no = document.createElement('button');
      no.className = 'btn';
      no.value = 'no';
      no.textContent = opts.no || 'Cancel';
      var yes = document.createElement('button');
      yes.className = 'btn ' + (opts.danger ? 'btn-danger-solid' : 'btn-primary');
      yes.value = 'yes';
      yes.textContent = opts.yes || 'Continue';
      row.appendChild(no);
      if (opts.choices) opts.choices.forEach(function (c, i) {
        var b = document.createElement('button');
        b.className = 'btn' + (i === 0 ? ' btn-primary' : '');
        b.value = 'choice:' + c[0];
        b.textContent = c[1];
        row.appendChild(b);
      });
      else row.appendChild(yes);
      form.appendChild(p); form.appendChild(row);
      dlg.appendChild(form);
      // A press on the dimmed page around the dialog cancels, as Escape does.
      dlg.addEventListener('click', function (e) { if (e.target === dlg) dlg.close('no'); });
      dlg.addEventListener('close', function () {
        var v = dlg.returnValue || '';
        dlg.remove();
        resolve(opts.choices ? (v.indexOf('choice:') === 0 ? v.slice(7) : null) : v === 'yes');
      });
      document.body.appendChild(dlg);
      dlg.showModal();
      // Cancel takes the focus, so Enter never removes something by accident.
      no.focus();
    });
  }

  function pcConfirm(el, message, opts) {
    if (el && el._pcConfirmed) { el._pcConfirmed = false; return true; }
    pcAsk(message, opts).then(function (ok) {
      if (!ok || !el) return;
      el._pcConfirmed = true;
      if (el.tagName === 'FORM') { if (el.requestSubmit) el.requestSubmit(); else el.dispatchEvent(new Event('submit', { cancelable: true })); }
      else el.click();
    });
    return false;
  }

  function pcChoose(message, choices, opts) {
    var o = {}; for (var k in (opts || {})) o[k] = opts[k];
    o.choices = choices;
    return pcAsk(message, o);
  }

  /* A check in lib/checks.js answers 409 with { confirm: '<name>' } and its message is the question (Alex,
     2026-12-30). send(names) makes the request with those names in it. When the person goes on, it is sent again
     with this check's name added, and a second check can still ask after the first. When they do not, the error
     comes back with asked set, so a form can show it and an upload can leave the photo out. */
  function pcSaveAsking(send) {
    var names = [];
    function go() {
      return send(names.slice()).catch(function (err) {
        var q = err.status === 409 && err.data && err.data.confirm;
        if (!q || names.indexOf(q) >= 0) throw err;
        var d = err.data, yes = d.yes || 'Save anyway';
        var ask = d.link ? pcChoose(err.message, [['open', d.link_text || 'Open it'], ['yes', yes]], { no: d.no }) : pcAsk(err.message, { yes: yes, no: d.no });
        return ask.then(function (v) {
          if (v === true || v === 'yes') { names.push(q); return go(); }
          if (v === 'open') window.open(d.link, '_blank', 'noopener');
          err.asked = true;
          throw err;
        });
      });
    }
    return go();
  }

  window.pcAsk = pcAsk;
  window.pcSaveAsking = pcSaveAsking;
  window.pcChoose = pcChoose;
  window.pcConfirm = pcConfirm;
})();
