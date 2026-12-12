// The Print button on the monthly breeder report (lib/breeder-report.js), and a new month shows at once.
(function () {
  var p = document.getElementById('print');
  if (p) p.addEventListener('click', function () { window.print(); });
  var m = document.getElementById('month');
  if (m) m.addEventListener('change', function () { m.form.submit(); });
})();
