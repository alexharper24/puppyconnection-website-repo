// Exercises the scheduled jobs (lib/jobs.js) against the local simulation, through the
// admin's Run now route, which runs the same code as the cron.
//
//   node app/dev/jobs-test.mjs        with pc-portal on 8787 and pc-admin on 8788
//
// It makes a real (non-imported) breeder with three listed puppies, moves their expiry
// dates directly in the database, and checks each job does what lib/jobs.js says.

import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '..');
const WRANGLER = process.env.WRANGLER_JS || path.resolve(APP, '../../teapup-website-repo/admin/node_modules/wrangler/bin/wrangler.js');
const PORTAL = process.env.PORTAL || 'http://localhost:8787', ADMIN = process.env.ADMIN || 'http://localhost:8788';
let fails = 0;
function check(name, ok, detail) { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `\n      ${detail}` : ''}`); if (!ok) fails += 1; }

function sql(command) {
  const out = execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', 'puppyconnection', '--local', '--persist-to', path.join(APP, '.state'),
    '--config', path.join(APP, 'portal/wrangler.jsonc'), '--json', '--command', command], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
}
const iso = (ms) => new Date(ms).toISOString().slice(0, 19) + 'Z';

let cookie = '';
async function req(base, method, p, body, raw) {
  const headers = { origin: base };
  if (base === PORTAL && cookie) headers.cookie = cookie;
  let b;
  if (raw) { headers['content-type'] = raw.type; b = raw.bytes; }
  else if (body instanceof URLSearchParams) { headers['content-type'] = 'application/x-www-form-urlencoded'; b = body; }
  else if (body !== undefined) { headers['content-type'] = 'application/json'; b = JSON.stringify(body); }
  const r = await fetch(base + p, { method, headers, body: b, redirect: 'manual' });
  const set = r.headers.get('set-cookie'); if (set && base === PORTAL) cookie = set.split(';')[0];
  const t = await r.text(); let data; try { data = JSON.parse(t); } catch { data = t; }
  return { status: r.status, data };
}

async function main() {
  // Expiry only runs when listings have an end date, so this run turns it on and puts it back.
  const before = sql("SELECT value FROM settings WHERE key = 'listing_days'")[0]?.value ?? '0';
  sql("UPDATE settings SET value = '60' WHERE key = 'listing_days'");
  try { await body(); } finally { sql(`UPDATE settings SET value = '${before}' WHERE key = 'listing_days'`); }
  console.log(fails ? `\n${fails} failed` : '\nall passed');
  process.exit(fails ? 1 : 0);
}

async function body() {
  const email = `jobs-${Date.now().toString(36)}@breeders.test`;
  // Sign-up is rate limited per minute, so after the other suites this may need one wait.
  let started = await req(PORTAL, 'POST', '/auth/signup', { email, business_name: 'Jobs Test Kennel' });
  if (started.status === 429) {
    console.log('sign-up rate limited, waiting a minute');
    await new Promise((r) => setTimeout(r, 65000));
    started = await req(PORTAL, 'POST', '/auth/signup', { email, business_name: 'Jobs Test Kennel' });
  }
  check('the test breeder can start signing up', started.status === 200, JSON.stringify(started.data));
  const mail = (await req(PORTAL, 'GET', `/dev/mail.json?to=${encodeURIComponent(email)}`)).data;
  await req(PORTAL, 'POST', '/auth/set-password', new URLSearchParams({ t: new URL(mail[0].link).searchParams.get('t'), password: 'correct horse battery staple', confirm: 'correct horse battery staple' }));
  let me = (await req(PORTAL, 'GET', '/api/me')).data;
  await req(PORTAL, 'PUT', '/api/profile', { version: me.profile.version, business_name: 'Jobs Test Kennel', public_phone: '555-0100', city: 'Goshen', state: 'IN', description: 'A test kennel.' });
  await req(PORTAL, 'POST', '/api/profile/submit', { accept_terms: true, confirm_seller: true, reference: { name: 'Dr. Sam Example', role: 'vet', contact: '(260) 555-0199' } });
  await req(ADMIN, 'POST', `/api/breeders/${me.id}/approve`, {});
  const litter = (await req(PORTAL, 'POST', '/api/litters', { breed_id: 'breed-havanese', born_on: '2026-09-01', ready_on: '2026-10-27' })).data;
  const jpg = { type: 'image/jpeg', bytes: new Uint8Array(fs.readFileSync(path.join(HERE, 'fixtures/gps-test.jpg'))) };
  const ids = [];
  for (const name of ['Soon', 'Gone', 'Cart']) {
    const p = (await req(PORTAL, 'POST', '/api/puppies', { litter_id: litter.id, name, sex: 'female', color: 'Red', price: '1500', deposit: '300', includes: [] })).data;
    await req(PORTAL, 'POST', `/api/puppies/${p.id}/photos?confirm=photo`, undefined, jpg);
    ids.push(p.id);
  }
  const [soon, gone, cart] = ids;
  for (const id of [soon, gone]) await req(ADMIN, 'POST', `/api/puppies/${id}/comp`, {});
  sql(`UPDATE puppies SET expires_at = '${iso(Date.now() + 2 * 86400000)}' WHERE id = '${soon}'`);
  sql(`UPDATE puppies SET expires_at = '${iso(Date.now() - 3600000)}' WHERE id = '${gone}'`);

  // expiry
  let r = await req(ADMIN, 'POST', '/api/jobs/expiry/run', {});
  check('expiry runs', r.status === 200 && r.data.ok, JSON.stringify(r.data));
  check('a listing two days from its end is warned', r.data.warned >= 1, JSON.stringify(r.data));
  check('a listing past its end is expired', r.data.expired >= 1, JSON.stringify(r.data));
  const [s1] = sql(`SELECT expiry_warned_at FROM puppies WHERE id = '${soon}'`);
  const [g1] = sql(`SELECT publication_state FROM puppies WHERE id = '${gone}'`);
  check('the warned listing is marked warned and stays live', !!s1.expiry_warned_at);
  check('the expired listing is off the site', g1.publication_state === 'expired');
  check('the expired listing is out of the public view', sql(`SELECT COUNT(*) AS n FROM public_puppies WHERE id = '${gone}'`)[0].n === 0);
  const box = (await req(PORTAL, 'GET', `/dev/mail.json?to=${encodeURIComponent(email)}`)).data;
  check('the breeder got an ending-soon email naming the puppy', box.some((m) => /ends? soon/.test(m.subject) && /Soon/.test(m.subject + m.body)), JSON.stringify(box.map((m) => m.subject)));
  check('the breeder got an ended email', box.some((m) => /has ended|have ended/.test(m.subject)), JSON.stringify(box.map((m) => m.subject)));
  r = await req(ADMIN, 'POST', '/api/jobs/expiry/run', {});
  const again = (await req(PORTAL, 'GET', `/dev/mail.json?to=${encodeURIComponent(email)}`)).data;
  check('running expiry again sends no second warning', again.filter((m) => /ends? soon/.test(m.subject)).length === 1, JSON.stringify(again.map((m) => m.subject)));

  // reconcile: an abandoned checkout is closed and its hold released
  const co = (await req(PORTAL, 'POST', '/api/checkouts', { puppy_ids: [cart] })).data;
  const coId = sql(`SELECT checkout_id FROM puppy_holds WHERE puppy_id = '${cart}'`)[0]?.checkout_id;
  check('starting a checkout holds the puppy', !!coId, JSON.stringify(co));
  sql(`UPDATE checkouts SET expires_at = '${iso(Date.now() - 60000)}' WHERE id = '${coId}'`);
  r = await req(ADMIN, 'POST', '/api/jobs/reconcile/run', {});
  check('reconcile closes the abandoned checkout', r.data.ok && r.data.closed >= 1, JSON.stringify(r.data));
  check('the checkout is marked expired', sql(`SELECT status FROM checkouts WHERE id = '${coId}'`)[0].status === 'expired');
  check('the puppy is free to pay for again', sql(`SELECT COUNT(*) AS n FROM puppy_holds WHERE puppy_id = '${cart}'`)[0].n === 0);

  // housekeeping and backup
  r = await req(ADMIN, 'POST', '/api/jobs/housekeeping/run', {});
  check('housekeeping runs', r.data.ok, JSON.stringify(r.data));
  r = await req(ADMIN, 'POST', '/api/jobs/backup/run', {});
  check('the backup holds every table', r.data.ok && r.data.rows > 1000 && /^backups\/\d{4}-\d{2}-\d{2}\.json\.gz$/.test(r.data.key), JSON.stringify(r.data));
  check('the backup is not served by the media route', (await fetch(`${PORTAL}/media/${encodeURIComponent(r.data.key)}`)).status === 404);

  // The breeder link check (2026-10-07). Three puppies point at the local site Worker: a page
  // that answers, one that does not exist, and /index.html, which lands on the home page. Local
  // http:// addresses sort before every real https:// link, so a batch of three checks only these.
  const pups = sql("SELECT id, breeder_url FROM puppies WHERE id IN (SELECT id FROM public_puppies) ORDER BY id LIMIT 3");
  // A stand-in breeder site on a free port, unless SITE names one (2026-12-05). The test used to need the
  // generated site's Worker on 8791 started by hand, and every link read broken without it.
  const stand = process.env.SITE ? null : http.createServer((q, s) => {
    if (q.url === '/index.html') { s.writeHead(301, { location: '/' }); s.end(); return; }
    if (q.url === '/' || q.url === '/breeds.html') { s.writeHead(200, { 'content-type': 'text/html' }); s.end('<p>ok</p>'); return; }
    s.writeHead(404); s.end();
  });
  if (stand) await new Promise((res) => stand.listen(0, '127.0.0.1', res));
  const SITE = process.env.SITE || `http://127.0.0.1:${stand.address().port}`;
  const targets = [`${SITE}/breeds.html`, `${SITE}/no-such-page-${Date.now()}.html`, `${SITE}/index.html`];
  const batchBefore = sql("SELECT value FROM settings WHERE key = 'link_batch'")[0]?.value;
  try {
    sql("INSERT INTO settings (key, value) VALUES ('link_batch', '3') ON CONFLICT (key) DO UPDATE SET value = '3'");
    pups.forEach((p, i) => sql(`UPDATE puppies SET breeder_url = '${targets[i]}' WHERE id = '${p.id}'`));
    r = await req(ADMIN, 'POST', '/api/jobs/links/run', {});
    check('the link check takes three links and sorts them as working, broken and home page', r.data.ok && r.data.checked === 3 && r.data.working === 1 && r.data.broken === 1 && r.data.home === 1, JSON.stringify(r.data));
    const rows = sql(`SELECT url, verdict, failing_since FROM link_checks WHERE url LIKE '${SITE}%' ORDER BY url`);
    const v = Object.fromEntries(rows.map((x) => [x.url, x]));
    check('a working link is recorded ok with no failing date', v[targets[0]]?.verdict === 'ok' && !v[targets[0]].failing_since, JSON.stringify(rows));
    check('a missing page is recorded broken, and one that lands on the home page as home', v[targets[1]]?.verdict === 'broken' && v[targets[1]].failing_since && v[targets[2]]?.verdict === 'home', JSON.stringify(rows));
    const att = (await req(ADMIN, 'GET', '/api/attention')).data;
    const listed = (att.broken_links || []).map((x) => x.url);
    check('Needs attention lists the broken and home-page links and not the working one', listed.includes(targets[1]) && listed.includes(targets[2]) && !listed.includes(targets[0]), JSON.stringify(att.broken_links));
    const since = v[targets[1]].failing_since;
    await new Promise((res) => setTimeout(res, 1100));
    r = await req(ADMIN, 'POST', '/api/jobs/links/run', {});
    const again = sql(`SELECT failing_since FROM link_checks WHERE url = '${targets[1]}'`)[0];
    check('a link still broken on the next run keeps the date it first failed', r.data.ok && again.failing_since === since, JSON.stringify([since, again]));
  } finally {
    pups.forEach((p) => sql(`UPDATE puppies SET breeder_url = ${p.breeder_url == null ? 'NULL' : `'${String(p.breeder_url).replace(/'/g, "''")}'`} WHERE id = '${p.id}'`));
    sql(`DELETE FROM link_checks WHERE url LIKE '${SITE}%'`);
    sql(batchBefore == null ? "DELETE FROM settings WHERE key = 'link_batch'" : `UPDATE settings SET value = '${batchBefore}' WHERE key = 'link_batch'`);
    if (stand) stand.close();
  }

  // Launch workplan D1 (lib/retention.js). The full rules are in retention-test.mjs on Node. This runs
  // the job once on the local D1 and the local R2 bucket through Run now, with their foreign keys.
  {
    const B = `jobs-closed-${Date.now().toString(36)}`, t = iso(Date.now()), closed = iso(Date.now() - 31 * 86400000);
    sql(`INSERT INTO breeders (id, email, status, created_at, updated_at) VALUES ('${B}', '${B}@breeders.test', 'approved', '${t}', '${t}');
      INSERT INTO breeder_profiles (breeder_id, business_name, slug, updated_at) VALUES ('${B}', 'Closed Jobs Kennel', '${B}', '${t}');
      INSERT INTO litters (id, breeder_id, breed_id, created_at, updated_at) VALUES ('${B}-l', '${B}', 'breed-havanese', '${t}', '${t}');
      INSERT INTO puppies (id, breeder_id, litter_id, slug, name, payment_state, publication_state, created_at, updated_at) VALUES ('${B}-p', '${B}', '${B}-l', '${B}-p', 'Closed Pup', 'paid', 'published', '${t}', '${t}');
      INSERT INTO photos (id, breeder_id, puppy_id, r2_key, content_type, position, created_at) VALUES ('${B}-ph', '${B}', '${B}-p', 'uploads/${B}/${B}-ph.jpg', 'image/jpeg', 0, '${t}');
      INSERT INTO checkouts (id, breeder_id, status, price_id, quantity, unit_amount_cents, amount_total_cents, created_at) VALUES ('${B}-co', '${B}', 'paid', 'p', 1, 1499, 1499, '${t}');
      INSERT INTO checkout_items (checkout_id, puppy_id, breeder_id) VALUES ('${B}-co', '${B}-p', '${B}');
      INSERT INTO sessions (token_hash, breeder_id, created_at, expires_at, last_seen_at) VALUES ('${B}-s', '${B}', '${t}', '${t}', '${t}');
      INSERT INTO account_requests (id, breeder_id, kind, created_at, resolved_at, resolved_by) VALUES ('${B}-ar', '${B}', 'close', '${closed}', '${closed}', 'amber@puppyconnection.test');`);
    const r2Args = (verb, ...rest) => [WRANGLER, 'r2', 'object', verb, `puppyconnection-files/uploads/${B}/${B}-ph.jpg`, ...rest, '--local', '--persist-to', path.join(APP, '.state'), '--config', path.join(APP, 'portal/wrangler.jsonc')];
    execFileSync(process.execPath, r2Args('put', '--file', path.join(APP, 'dev/fixtures/gps-test.jpg'), '--content-type', 'image/jpeg'), { cwd: APP, stdio: 'ignore' });
    const run = await req(ADMIN, 'POST', '/api/jobs/retention/run', {});
    const left = sql(`SELECT (SELECT COUNT(*) FROM breeder_profiles WHERE breeder_id = '${B}') + (SELECT COUNT(*) FROM puppies WHERE breeder_id = '${B}')
      + (SELECT COUNT(*) FROM litters WHERE breeder_id = '${B}') + (SELECT COUNT(*) FROM photos WHERE breeder_id = '${B}') + (SELECT COUNT(*) FROM sessions WHERE breeder_id = '${B}') AS n,
      (SELECT puppy_name FROM checkout_items WHERE checkout_id = '${B}-co') AS kept, (SELECT removed_at FROM account_requests WHERE id = '${B}-ar') AS removed`)[0];
    let fileGone = false;
    try { execFileSync(process.execPath, r2Args('get', '--pipe'), { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'] }); } catch { fileGone = true; }
    check('Run now retention removes a closed account on the local D1 and its photo from the local bucket, and keeps its payment with the puppy name',
      run.status === 200 && run.data.ok && left.n === 0 && left.kept === 'Closed Pup' && !!left.removed && fileGone, JSON.stringify({ run: run.data, left, fileGone }));
  }

  // The jobs only the timers run, run once here, because a freshly reset database has no run of them (2026-12-05).
  for (const j of ['campaigns', 'videos', 'photos', 'inactivity', 'drafts']) {
    const ran = await req(ADMIN, 'POST', `/api/jobs/${j}/run`, {});
    check(`Run now runs the ${j} job`, ran.status === 200 && ran.data.ok, JSON.stringify(ran.data));
  }
  const jobs = (await req(ADMIN, 'GET', '/api/jobs')).data;
  check('the admin shows all eleven jobs that are on, and not breed alerts while they are off, sending to the mailing list, the video and photo checks, the inactivity schedule and retention included', jobs.length === 11 && !jobs.some((j) => j.job === 'breed_alerts') && jobs.some((j) => j.job === 'retention') && jobs.some((j) => j.job === 'campaigns') && jobs.some((j) => j.job === 'videos') && jobs.some((j) => j.job === 'photos') && jobs.some((j) => j.job === 'inactivity') && jobs.every((j) => j.last_run_at && !j.last_error), JSON.stringify(jobs));
  check('an unknown job is refused', (await req(ADMIN, 'POST', '/api/jobs/nothing/run', {})).status === 404);
  check('Run now refuses a request from another site', (await fetch(`${ADMIN}/api/jobs/expiry/run`, { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'application/json' }, body: '{}' })).status === 403);

}
main().catch((e) => { console.error(e); process.exit(1); });
