// The monthly breeder report (Amber via Alex, 2026-12-12, lib/breeder-report.js): the month's
// views and clicks for the kennel page and the puppy pages, the month before, the listed puppies,
// Could do more, the printed page, the overview, Print all, and who may open them. Runs the real
// lib/ code and the admin Worker on Node over SQLite (dev/node-env.mjs).
//
//   node app/dev/breeder-report-test.mjs
//
// No server is needed.

import { d1, freshSchema } from './node-env.mjs';
import { breederReports, pickMonth, reportMonths, shiftMonth, monthDays, reportHtml, LATE_DAYS } from '../lib/breeder-report.js';

let fails = 0, passes = 0;
const check = (name, ok, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${!ok && detail ? `\n      ${detail}` : ''}`); if (ok) passes += 1; else fails += 1; };
const t = '2026-10-01T12:00:00Z';

const db = d1();
await freshSchema(db);
// Count every query, because Print all must stay inside the free plan's 50 D1 queries a request.
let queries = 0;
const counted = { ...db, prepare: (sql) => { queries += 1; return db.prepare(sql); } };

await db.prepare("INSERT OR IGNORE INTO breeds (id, slug, name) VALUES ('breed-havanese', 'havanese', 'Havanese')").run();
const breed = (await db.prepare("SELECT id FROM breeds WHERE slug = 'havanese'").first()).id;
const K = [
  ['rep-a', 'Alder Creek Puppies', 'alder-creek-puppies', 'Jane Miller', 'Goshen', 'IN', 'approved'],
  ['rep-b', 'Birch Hill Kennel', 'birch-hill-kennel', null, 'Topeka', 'IN', 'approved'],
  ['rep-c', 'Cedar Pending Kennel', 'cedar-pending', null, null, null, 'pending'],
];
const P = [
  // id, breeder, name, sex, publication, availability, payment, ready_on, extra
  ['pa1', 'rep-a', 'Daisy', 'female', 'published', 'available', 'paid', '2026-12-01', {}],
  ['pa2', 'rep-a', 'Max', 'male', 'published', 'pending', 'paid', '2026-12-01', {}],
  ['pa3', 'rep-a', 'Rosie', 'female', 'published', 'available', 'paid', '2026-10-01', {}],             // ready long ago, still available
  ['pa4', 'rep-a', 'Bear', 'male', 'draft', 'available', 'unpaid', '2026-12-20', { nophoto: true }],   // a draft with no photo
  ['pa5', 'rep-a', 'Lulu', 'female', 'published', 'available', 'paid', '2026-12-01', { inactive_stage: 'reminded_1' }],
  ['pa6', 'rep-a', 'Sunny', 'female', 'published', 'placed', 'paid', '2026-11-01', { placed_at: '2026-11-20T00:00:00Z' }],
  ['pa7', 'rep-a', 'Coco', 'female', 'expired', 'available', 'paid', '2026-11-01', { expires_at: '2026-11-15T00:00:00Z' }],
  ['pa8', 'rep-a', 'Old Ben', 'male', 'expired', 'available', 'paid', '2026-08-01', { expires_at: '2026-09-15T00:00:00Z' }], // ended before the month
  ['pb1', 'rep-b', 'Pip', 'male', 'draft', 'available', 'unpaid', '2026-12-20', { nophoto: true }],
];
await db.batch([
  ...K.map(([id, name, slug, contact, city, state, status]) => db.prepare("INSERT INTO breeders (id, email, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").bind(id, `${id}@breeders.test`, status, t, t)),
  ...K.map(([id, name, slug, contact, city, state]) => db.prepare('INSERT INTO breeder_profiles (breeder_id, business_name, slug, contact_name, city, state, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)').bind(id, name, slug, contact, city, state, t)),
  ...K.map(([id]) => db.prepare("INSERT INTO litters (id, breeder_id, breed_id, born_on, ready_on, created_at, updated_at) VALUES (?, ?, ?, '2026-08-01', '2026-10-01', ?, ?)").bind(`lit-${id}`, id, breed, t, t)),
]);
for (const [id, b, name, sex, pub, avail, pay, ready, x] of P) {
  const lit = `lit-${id}`;
  await db.prepare("INSERT INTO litters (id, breeder_id, breed_id, born_on, ready_on, created_at, updated_at) VALUES (?, ?, ?, '2026-08-01', ?, ?, ?)").bind(lit, b, breed, ready, t, t).run();
  await db.prepare(`INSERT INTO puppies (id, breeder_id, litter_id, slug, name, sex, price_cents, payment_state, publication_state, availability, published_at, expires_at, inactive_stage, stage_at, placed_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 150000, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, b, lit, `${id}-slug`, name, sex, pay, pub, avail, pub === 'draft' ? null : t,
    x.expires_at || null, x.inactive_stage || null, x.inactive_stage ? '2026-12-05T00:00:00Z' : null, x.placed_at || null, t, t).run();
  if (!x.nophoto) await db.prepare("INSERT INTO photos (id, breeder_id, puppy_id, r2_key, position, aspect, focus_x, focus_y, created_at) VALUES (?, ?, ?, ?, 0, 1, 0.5, 0.3, ?)").bind(`ph-${id}`, b, id, `photos/${id}.jpg`, t).run();
}
// A photo sent back by the photo check is never the cover.
await db.prepare("INSERT INTO photos (id, breeder_id, puppy_id, r2_key, position, aspect, quality, created_at) VALUES ('ph-pb1-bad', 'rep-b', 'pb1', 'photos/pb1-bad.jpg', 0, 1, 'sent_back', ?)").bind(t).run();

// Views and clicks. November is the report month; October is the month before.
const stat = (pid, day, v, c) => db.prepare('INSERT INTO puppy_stats (puppy_id, day, views, clicks) VALUES (?, ?, ?, ?)').bind(pid, day, v, c);
const page = (p, day, v, c) => db.prepare('INSERT INTO page_stats (page, day, views, clicks) VALUES (?, ?, ?, ?)').bind(p, day, v, c);
await db.batch([
  stat('pa1', '2026-11-01', 10, 2), stat('pa1', '2026-11-30', 5, 1), stat('pa1', '2026-12-01', 99, 9), stat('pa1', '2026-10-31', 4, 1),
  stat('pa2', '2026-11-10', 7, 0), stat('pa3', '2026-11-11', 3, 1), stat('pa6', '2026-11-12', 6, 2), stat('pa7', '2026-11-05', 8, 3),
  stat('pb1', '2026-11-05', 0, 0),
  page('breeder-alder-creek-puppies', '2026-11-03', 20, 4), page('breeder-alder-creek-puppies', '2026-10-15', 2, 0), page('breeder-alder-creek-puppies', '2026-12-02', 50, 5),
  page('breeder-birch-hill-kennel', '2026-11-03', 3, 1), page('breeders', '2026-11-03', 500, 50),
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('mailing_address', 'PO Box 55, Milford, IN 46542')"),
]);
// A family who signed a guarantee: the report must never carry them.
await db.prepare(`INSERT INTO guarantee_signings (id, breeder_id, puppy_id, puppy_name, business_name, family_name, family_email, token_hash, r2_key, content_type, bytes, sha256, sent_at, sent_by, expires_at)
  VALUES ('gs1', 'rep-a', 'pa6', 'Sunny', 'Alder Creek Puppies', 'Pat Familyname', 'pat.family@example.test', 'h1', 'g/1', 'application/pdf', 1, 'x', ?, 'amber', ?)`).bind(t, t).run();

console.log('\n-- months');
check('the month defaults to last month', pickMonth(null, '2026-12-12') === '2026-11');
check('a month before counting began, a future month or a malformed one falls back to last month',
  pickMonth('2026-10', '2026-12-12') === '2026-11' && pickMonth('2027-01', '2026-12-12') === '2026-11' && pickMonth('2026-13', '2026-12-12') === '2026-11');
check('in November 2026 the default is November itself, the first month counted', pickMonth(null, '2026-11-20') === '2026-11');
check('this month can be asked for', pickMonth('2026-12', '2026-12-12') === '2026-12');
check('the picker offers this month back to November 2026, newest first', reportMonths('2027-02-03').join() === '2027-02,2027-01,2026-12,2026-11');
check('months shift across a year and know their last day', shiftMonth('2027-01', -1) === '2026-12' && monthDays('2028-02').to === '2028-02-29');

console.log('\n-- one breeder\'s month');
queries = 0;
const [a] = await breederReports({ DB: counted }, ['rep-a'], '2026-11', '2026-12-12');
check('the kennel page counts November only', a.kennel.views === 20 && a.kennel.clicks === 4 && a.kennel.prev_views === 2, JSON.stringify(a.kennel));
check('the puppy pages count November only, including puppies placed or off the site', a.puppies.views === 10 + 5 + 7 + 3 + 6 + 8 && a.puppies.clicks === 2 + 1 + 1 + 2 + 3, JSON.stringify(a.puppies));
check('the month before is October', a.puppies.prev_views === 4 && a.puppies.prev_clicks === 1 && a.prev_counted === false && a.prev_month === '2026-10',
  'October is before counting began, so it is marked not counted');
check('the totals add the kennel page and the puppy pages', a.total.views === a.kennel.views + a.puppies.views && a.total.clicks === a.kennel.clicks + a.puppies.clicks);
check('listed puppies are the ones on the site and not placed, available first', a.listed.map((p) => p.name).join() === 'Daisy,Rosie,Lulu,Max', a.listed.map((p) => p.name).join());
check('each listed puppy carries its month and its cover photo with the face position', a.listed[0].views === 15 && a.listed[0].clicks === 3 && a.listed[0].photo.url === '/media/ph-pa1/card' && a.listed[0].photo.fy === 0.3);
check('placed puppies still on the site are summed apart', a.gone_home.count === 1 && a.gone_home.views === 6);
check('puppies no longer on the site that were still viewed are summed apart', a.off_site.count === 1 && a.off_site.views === 8);
check('one breeder costs five queries', queries === 5, `${queries}`);
const kinds = a.more.map((m) => `${m.kind}:${m.puppies.join('+')}`).sort().join();
check('Could do more lists the draft, the photo reminder, the late puppy and the ended listing', kinds === 'draft:Bear,ended:Coco,late:Rosie,photo:Lulu', kinds);
check('a listing that ended before the month is not listed', !a.more.some((m) => m.puppies.includes('Old Ben')));
check('a draft with no photo is told to add photos, then list', /add photos of him under Litters and puppies, then list him under Pay to list/.test(a.more.find((m) => m.kind === 'draft').text));
check(`a puppy is late only ${LATE_DAYS} days after her ready date`, !a.more.some((m) => m.puppies.includes('Daisy')));
check('each item says what to do in the portal', a.more.every((m) => /portal/.test(m.text)));
{
  const { couldDoMore } = await import('../lib/breeder-report.js');
  const many = couldDoMore([
    { name: 'Abel', sex: 'male', is_public: true, publication_state: 'published', availability: 'available', ready_on: '2026-09-01' },
    { name: 'Andre', sex: 'male', is_public: true, publication_state: 'published', availability: 'available', ready_on: '2026-04-07' },
    { name: 'Winter', sex: 'female', is_public: true, publication_state: 'published', availability: 'available', ready_on: '2026-09-08' },
  ], { from: '2026-11-01', lateBefore: '2026-11-14' });
  check('puppies needing the same thing share one item, oldest ready date first', many.length === 1 && /Andre \(April 7\), Abel \(September 1\) and Winter \(September 8\)/.test(many[0].text), JSON.stringify(many));
}

console.log('\n-- every approved breeder');
queries = 0;
const all = await breederReports({ DB: counted }, null, '2026-11', '2026-12-12');
check('Print all covers every approved breeder and no pending one, by name', all.map((r) => r.id).join() === 'rep-a,rep-b');
check('Print all stays at five queries however many breeders', queries === 5, `${queries}`);
const b = all[1];
check('a breeder with nothing listed shows none, and the sent-back photo is not a cover', b.listed.length === 0 && b.drafts === 1 && b.more[0].kind === 'draft' && /add photos/.test(b.more[0].text));
const dec = (await breederReports({ DB: db }, ['rep-a'], '2026-12', '2026-12-12'))[0];
check('this month runs to today and is marked so far', dec.partial === '2026-12-12' && dec.kennel.views === 50 && dec.prev_counted === true && dec.total.prev_views === a.total.views && dec.total.views === 50 + 99);

console.log('\n-- the printed page');
const html = reportHtml(a, { portal: 'https://portal.puppy-connection.com' });
check('it greets the contact by first name and names the month', /Hi Jane,/.test(html) && /November 2026/.test(html));
check('the address block holds the contact, the kennel and the town', /<address class="to">Jane Miller<br>Alder Creek Puppies<br>Goshen, IN<\/address>/.test(html));
check('the return address comes from the mailing address setting', /PO Box 55, Milford, IN 46542/.test(html));
check('the month before reads as not counted yet in November 2026', /Counting began November 1, 2026/.test(html) && /Not counted yet/.test(html));
check('the clicks are labeled as one count of every contact button', /counted together/.test(html) && /website, phone, email or Facebook/.test(html));
check('it names no other service and no family', !/RDB|Responsible Dog|Pat Familyname|pat\.family/i.test(html));
check('the portal address is given', /portal\.puppy-connection\.com/.test(html));
check('it has no dash joining clauses in its copy', !/ [—–] /.test(html));

console.log('\n-- the admin routes');
const { default: worker } = await import(new URL('../admin/worker.js', import.meta.url));
await db.batch([
  db.prepare("INSERT INTO people (email, name, role, added_at) VALUES ('owner@puppyconnection.test', 'Amber', 'owner', ?)").bind(t),
  db.prepare("INSERT INTO people (email, name, role, added_at) VALUES ('staff@puppyconnection.test', 'Hope', 'staff', ?)").bind(t),
]);
const ORIGIN = 'http://localhost:8788';
const ctx = { waitUntil() {}, passThroughOnException() {} };
async function call(email, p) {
  const env = { DEV_MODE: 'local', DEV_IDENTITY: email, DB: db, PORTAL_ORIGIN: 'https://portal.puppy-connection.com' };
  const res = await worker.fetch(new Request(ORIGIN + p, { headers: { accept: 'text/html,application/json' } }), env, ctx);
  return { status: res.status, type: res.headers.get('content-type') || '', text: await res.text(), csp: res.headers.get('content-security-policy') || '' };
}
for (const who of ['owner@puppyconnection.test', 'staff@puppyconnection.test']) {
  const role = who.startsWith('owner') ? 'the owner' : 'staff';
  let r = await call(who, '/api/breeder-reports?month=2026-11');
  const d = r.status === 200 ? JSON.parse(r.text) : {};
  check(`${role} reads the overview`, r.status === 200 && d.month === '2026-11' && d.breeders.length === 2 && d.breeders[0].views === a.total.views && d.breeders[0].listed === 4 && d.breeders[1].listed === 0, r.text.slice(0, 200));
  r = await call(who, '/reports/breeders/rep-a?month=2026-11');
  check(`${role} opens one breeder's printable report`, r.status === 200 && /text\/html/.test(r.type) && /Alder Creek Puppies/.test(r.text) && /Print all breeders/.test(r.text) && /frame-ancestors 'none'/.test(r.csp));
  r = await call(who, '/reports/breeders?month=2026-11');
  check(`${role} opens Print all with a report for each approved breeder`, r.status === 200 && (r.text.match(/<article class="report"/g) || []).length === 2 && !/Cedar Pending/.test(r.text));
}
let r = await call('owner@puppyconnection.test', '/reports/breeders/no-such-breeder');
check('an unknown breeder is not found', r.status === 404);
r = await call('owner@puppyconnection.test', '/reports/breeders/rep-c');
check('a breeder not approved can still be read, with a note that they are not on the site', r.status === 200 && /not approved/.test(r.text));
r = await call('stranger@example.test', '/api/breeder-reports');
check('someone not on the sign-ins list is refused', r.status === 403 || r.status === 401, `${r.status}`);
r = await call('owner@puppyconnection.test', '/reports/breeders/rep-a?month=2026-11');
check('the page carries no family detail', !/Pat Familyname|pat\.family/.test(r.text));

console.log('\n-- which link a click was, kept for later (Alex, 2026-12-12)');
{
  const fs = await import('node:fs');
  const { recordBeacon, CLICK_KINDS } = await import('../lib/stats.js');
  await db.prepare("UPDATE breeders SET status = 'approved' WHERE id = 'rep-a'").run();
  const pub = await db.prepare("SELECT id, slug FROM public_puppies WHERE breeder_id = 'rep-a' LIMIT 1").first();
  const env = { DB: db, ASSETS: { fetch: async () => new Response(null, { status: 200 }) } };
  const send = (body) => recordBeacon(new Request('https://site.test/api/beacon', { method: 'POST',
    headers: { origin: 'https://site.test', 'user-agent': 'Mozilla/5.0 (Windows NT 10.0) Chrome/140.0' }, body: JSON.stringify(body) }), env);
  const kinds = async (page) => Object.fromEntries((await db.prepare('SELECT kind, SUM(clicks) AS n FROM click_kinds WHERE page = ? GROUP BY kind').bind(page).all()).results.map((r) => [r.kind, r.n]));
  const day = new Date().toISOString().slice(0, 10);
  const clicksOn = async (id) => (await db.prepare('SELECT COALESCE(SUM(clicks), 0) AS n FROM puppy_stats WHERE puppy_id = ? AND day = ?').bind(id, day).first()).n;
  const before = await clicksOn(pub.id);
  for (const t of ['phone', 'email', 'phone', 'reserve', 'made-up']) await send({ k: 'click', s: pub.slug, t });
  await send({ k: 'click', s: pub.slug });
  await send({ k: 'view', s: pub.slug, t: 'phone' });
  const k = await kinds(`puppy:${pub.id}`);
  check('a puppy page click is counted once and its link kept by kind, an unknown or missing kind as unknown', await clicksOn(pub.id) === before + 6
    && k.phone === 2 && k.email === 1 && k.reserve === 1 && k.unknown === 2 && Object.keys(k).length === 4, JSON.stringify(k));
  await send({ k: 'pclick', s: 'breeder-alder-creek-puppies', t: 'website' });
  await send({ k: 'page', s: 'breeder-alder-creek-puppies', t: 'website' });
  check('a kennel page click keeps its link, and a view keeps none', JSON.stringify(await kinds('breeder-alder-creek-puppies')) === '{"website":1}');
  const r = await breederReports({ DB: db }, ['rep-a'], new Date().toISOString().slice(0, 7), new Date().toISOString().slice(0, 10));
  check('the report still shows clicks as one number', typeof r[0].total.clicks === 'number' && !reportHtml(r[0], {}).match(/Facebook clicks|phone clicks/i));
  await db.exec('DROP TABLE click_kinds');
  const b2 = await clicksOn(pub.id);
  const res = await send({ k: 'click', s: pub.slug, t: 'email' });
  check('without the table, as before the migration runs, the click itself is still counted', res.why === 'counted' && await clicksOn(pub.id) === b2 + 1);
  const gen = fs.readFileSync(new URL('../build/generate.mjs', import.meta.url), 'utf8');
  const links = gen.match(/<a [^>]*(?:href="(?:tel|mailto):|puppy-out|target="_blank" rel="(?:sponsored )?noopener"><b>|Visit their website)[^`]*/g) || [];
  const counted = links.filter((l) => !/data-k="/.test(l) && !/#their/.test(l));
  check('every counted link the generator writes says its kind', !counted.length && CLICK_KINDS.filter((x) => x !== 'unknown').every((x) => gen.includes(`data-k="${x}"`)), counted.join('\n'));
  const mig = fs.readFileSync(new URL('../migrations/0116_click_kinds.sql', import.meta.url), 'utf8');
  check('migration 0116 makes the table and is safe to run twice', (await db.exec(mig), await db.exec(mig), true) && !!(await db.prepare("SELECT 1 FROM sqlite_master WHERE name = 'click_kinds'").first()));
  check('the nightly backup carries click_kinds', /'click_kinds'/.test(fs.readFileSync(new URL('../lib/jobs.js', import.meta.url), 'utf8').match(/BACKUP_TABLES = \[([\s\S]*?)\];/)[1]));
}

console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
