// Draft reminder emails (lib/drafts.js, migrations/0115, Amber via Alex 2026-12-12).
//
//   node app/dev/draft-reminder-test.mjs                 part 1 only, on Node with no server
//   PORTAL=http://localhost:8817 ADMIN=http://localhost:8818 node app/dev/draft-reminder-test.mjs --http
//
// Part 1 runs the real lib/drafts.js against a fresh copy of schema.sql on a moved clock. It proves the first
// reminder goes once the oldest draft is two days old and not before, a rerun sends nothing, no reminder comes
// within seven days, the weekly one does, an address that turned them off is skipped, and none comes once the
// drafts are listed or removed. It proves who never gets one: a suspended, pending or closed kennel, a person
// still invited, and a kennel whose only person turned them off. It proves which puppies are listed: ready ones
// with the fee, the others with what they need in the portal's words, and never a removed, placed, held,
// refunded or in-checkout puppy. With the switch off nothing is sent, and a dry run writes nothing.
//
// Part 2 (--http) needs the local portal and admin Workers. It proves the admin's Run now honors the switch,
// that the stop link changes nothing on GET, turns reminders off on the one-click POST and back on, and that the
// Account page shows and changes the signed-in person's own switch.

import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import path from 'node:path';
import { d1, freshSchema, APP } from './node-env.mjs';
import { draftReminderJob, draftReminderPlan, setDraftReminders } from '../lib/drafts.js';
import { TEMPLATES } from '../lib/mail.js';

let fails = 0, passes = 0;
function check(label, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? `\n      ${detail}` : ''}`);
  if (ok) passes += 1; else fails += 1;
}

const DAY = 86400000;
const T0 = Date.parse('2026-12-01T15:00:00Z');
const iso = (ms) => new Date(ms).toISOString().slice(0, 19) + 'Z';

async function part1() {
  const db = d1();
  await freshSchema(db);
  const env = { DB: db, EMAIL_MODE: 'log', PORTAL_ORIGIN: 'https://portal.test' };
  const run = (sql, ...a) => db.prepare(sql).bind(...a).run();
  const rows = async (sql, ...a) => (await db.prepare(sql).bind(...a).all()).results;
  const T = iso(T0);
  await run("INSERT INTO breeds (id, slug, name) VALUES ('br1', 'poodle', 'Poodle')");
  const kennel = async (id, email, status, business, extra = {}) => {
    await run('INSERT INTO breeders (id, email, status, legacy, first_signin_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      id, email, status, extra.legacy ? 1 : 0, extra.signedIn === false ? null : T, T, T);
    await run('INSERT INTO breeder_profiles (breeder_id, business_name, updated_at) VALUES (?, ?, ?)', id, business, T);
    await run("INSERT INTO litters (id, breeder_id, breed_id, born_on, created_at, updated_at) VALUES (?, ?, ?, '2026-11-01', ?, ?)", `L-${id}`, id, 'br1', T, T);
  };
  const puppy = async (id, breederId, name, o = {}) => {
    await run(`INSERT INTO puppies (id, breeder_id, litter_id, slug, name, sex, color, price_cents, payment_state, publication_state, availability, operator_hold, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'female', 'Red', ?, ?, ?, ?, ?, ?, ?)`, id, breederId, `L-${breederId}`, `pup-${id}`, name, o.price === undefined ? 90000 : o.price,
    o.paid || 'unpaid', o.state || 'draft', o.availability || 'available', o.hold ? 1 : 0, o.at || T, T);
    if (o.photo !== false) await run('INSERT INTO photos (id, breeder_id, puppy_id, r2_key, position, created_at) VALUES (?, ?, ?, ?, 0, ?)', `ph-${id}`, breederId, id, `photos/${id}.jpg`, T);
  };

  // Alpha: an approved kennel with a ready draft, a draft that needs a price and a photo, and drafts the email leaves out.
  await kennel('bA', 'dana@alpha.test', 'approved', 'Alpha Kennel');
  await run("INSERT INTO breeder_members (id, breeder_id, email, name, added_by, added_at, awaiting_accept) VALUES ('mA1', 'bA', 'Lee@Alpha.test', 'Lee', 'test', ?, 0)", T);
  await run("INSERT INTO breeder_members (id, breeder_id, email, name, added_by, added_at, awaiting_accept) VALUES ('mA2', 'bA', 'invited@alpha.test', 'Not Yet', 'test', ?, 1)", T);
  await puppy('pA1', 'bA', 'Mabel');
  await puppy('pA2', 'bA', 'Rosie', { price: null, photo: false });
  await puppy('pA3', 'bA', 'Gone Archived', { state: 'archived' });
  await puppy('pA4', 'bA', 'Gone Home', { availability: 'placed' });
  await puppy('pA5', 'bA', 'Live Listed', { paid: 'paid', state: 'published' });
  await puppy('pA6', 'bA', 'On Hold', { hold: true });
  await puppy('pA7', 'bA', 'Refunded Pup', { paid: 'refunded' });
  await puppy('pA8', 'bA', 'In Checkout');
  await run("INSERT INTO checkouts (id, breeder_id, status, price_id, quantity, unit_amount_cents, amount_total_cents, currency, created_at) VALUES ('co1', 'bA', 'open', 'price_test', 1, 1499, 1499, 'usd', ?)", T);
  await run("INSERT INTO puppy_holds (puppy_id, checkout_id, expires_at) VALUES ('pA8', 'co1', '2099-01-01T00:00:00Z')");
  // Kennels that never get one.
  await kennel('bS', 'paused@kennel.test', 'suspended', 'Paused Kennel'); await puppy('pS', 'bS', 'Paused Pup');
  await kennel('bP', 'pending@kennel.test', 'pending', 'Pending Kennel'); await puppy('pP', 'bP', 'Pending Pup');
  await kennel('bC', 'closed@kennel.test', 'approved', 'Closed Kennel'); await puppy('pC', 'bC', 'Closed Pup');
  await run("INSERT INTO account_requests (id, breeder_id, kind, created_at, resolved_at, resolved_by) VALUES ('ar1', 'bC', 'close', ?, ?, 'test')", T, T);
  await kennel('bO', 'stopped@kennel.test', 'approved', 'Stopped Kennel'); await puppy('pO', 'bO', 'Stopped Pup');
  await run("INSERT INTO draft_reminder_stops (email, stopped_at) VALUES ('Stopped@Kennel.test', ?)", T);
  // Newer: approved, with its only draft made a day after Alpha's.
  await kennel('bN', 'newer@kennel.test', 'approved', 'Newer Kennel'); await puppy('pN', 'bN', 'Newer Pup', { at: iso(T0 + DAY) });

  const mail = () => rows('SELECT to_addr, subject, body FROM dev_mailbox ORDER BY id');
  const sends = async () => (await mail()).length;
  const at = (ms) => ({ at: ms });

  // Off by default, as shipped.
  let r = await draftReminderJob(env, at(T0 + 3 * DAY));
  check('ships off: the job sends nothing and says how many kennels it would remind', r.off === true && r.would_remind === 2 && (await sends()) === 0, JSON.stringify(r));
  const before = (await rows('SELECT COUNT(*) AS n FROM draft_reminders'))[0].n;
  r = await draftReminderJob(env, { at: T0 + 3 * DAY, dryRun: true });
  check('a dry run reports the run and writes nothing', r.dry_run && r.kennels === 2 && r.emails === 3 && (await sends()) === 0
    && (await rows('SELECT COUNT(*) AS n FROM draft_reminders'))[0].n === before, JSON.stringify({ ...r, plan: undefined }));
  await run("UPDATE settings SET value = '1' WHERE key = 'draft_reminder_on'");

  r = await draftReminderJob(env, at(T0 + 2 * DAY - 3600000));
  check('no reminder before the oldest draft is two days old', r.reminded === 0 && (await sends()) === 0, JSON.stringify(r));

  const first = T0 + 2 * DAY + 3600000;
  r = await draftReminderJob(env, at(first));
  let m = await mail();
  check('the first reminder goes once a draft is two days old, to each person on the kennel', r.reminded === 1 && m.length === 2
    && m.map((x) => x.to_addr).sort().join() === 'dana@alpha.test,lee@alpha.test', JSON.stringify(m.map((x) => x.to_addr)));
  check('a person still invited gets none', !m.some((x) => /invited/.test(x.to_addr)));
  check('a suspended, pending or closed kennel gets none', !m.some((x) => /paused|pending|closed/.test(x.to_addr)));
  check('a kennel whose only person turned them off gets none and is not claimed', !m.some((x) => /stopped/.test(x.to_addr))
    && !(await rows("SELECT 1 FROM draft_reminders WHERE breeder_id = 'bO'")).length);
  const body = m[0].body;
  check('the subject counts the drafts', m[0].subject === '2 of your puppies are not on Puppy Connection yet', m[0].subject);
  check('a ready draft is listed with the fee', /Ready to list now for \$14\.99:\n\n {2}Mabel\n/.test(body), body);
  check('a draft not ready says what it needs in the portal\'s words', /Not ready to list yet:\n\n {2}Rosie\n {4}Before it can be paid for, it needs a price and a photo\./.test(body), body);
  check('removed, placed, listed, held, refunded and in-checkout puppies are left out',
    !/Gone Archived|Gone Home|Live Listed|On Hold|Refunded Pup|In Checkout/.test(body), body);
  check('the email links to the Overview and to the person\'s own stop link', body.includes('https://portal.test/#/\n')
    && /draft-reminders\/stop\?t=\S+/.test(body) && m[0].body.match(/stop\?t=(\S+)/)[1] !== m[1].body.match(/stop\?t=(\S+)/)[1]);
  const html = TEMPLATES.draft_reminder({ ready: [{ name: 'A' }], waiting: [], feeCents: 1499, portalUrl: 'https://p/#/', stopUrl: 'https://p/draft-reminders/stop?t=x' });
  check('the email carries the one-click unsubscribe headers', html.headers['List-Unsubscribe'] === '<https://p/draft-reminders/stop?t=x>'
    && html.headers['List-Unsubscribe-Post'] === 'List-Unsubscribe=One-Click' && html.subject === 'A is not on Puppy Connection yet');

  r = await draftReminderJob(env, at(first + 60000));
  check('a rerun of the job sends nothing twice', r.reminded === 0 && (await sends()) === 2, JSON.stringify(r));

  r = await draftReminderJob(env, at(first + DAY));
  check('the newer kennel gets its first reminder two days after its own draft', r.reminded === 1 && (await mail()).slice(-1)[0].to_addr === 'newer@kennel.test', JSON.stringify(r));

  r = await draftReminderJob(env, at(first + 6 * DAY));
  check('no second reminder within seven days', !(await mail()).slice(3).some((x) => /alpha/.test(x.to_addr)), JSON.stringify(r));

  // The weekly run a few minutes earlier in the day than the first still counts as a week.
  r = await draftReminderJob(env, at(first + 7 * DAY - 10 * 60000));
  m = (await mail()).slice(3);
  check('the weekly reminder goes seven days after the last', m.filter((x) => /alpha/.test(x.to_addr)).length === 2
    && (await rows("SELECT sends FROM draft_reminders WHERE breeder_id = 'bA'"))[0].sends === 2, JSON.stringify(m.map((x) => x.to_addr)));

  await setDraftReminders(env, 'lee@alpha.test', false, { type: 'breeder', email: 'lee@alpha.test' });
  const n1 = await sends();
  r = await draftReminderJob(env, at(first + 14 * DAY));
  m = (await mail()).slice(n1);
  check('an address that turned them off is skipped and the rest of the kennel still gets one', m.filter((x) => /alpha/.test(x.to_addr)).map((x) => x.to_addr).join() === 'dana@alpha.test',
    JSON.stringify(m.map((x) => x.to_addr)));

  // Mabel listed and Rosie removed: Alpha has no drafts left.
  await run("UPDATE puppies SET payment_state = 'paid', publication_state = 'published' WHERE id = 'pA1'");
  await run("UPDATE puppies SET publication_state = 'archived' WHERE id = 'pA2'");
  const n2 = await sends();
  r = await draftReminderJob(env, at(first + 21 * DAY));
  check('no reminder once the drafts are listed or removed', !(await mail()).slice(n2).some((x) => /alpha/.test(x.to_addr)), JSON.stringify(r));

  const plan = await draftReminderPlan(env, at(first + 28 * DAY));
  check('the plan no longer names Alpha', !plan.kennels.some((k) => k.breeder_id === 'bA'));
  check('each send has its audit row', (await rows("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'listing.draft_reminder' AND entity_id = 'bA'"))[0].n === 3);
}

// ---------------------------------------------------------------- part 2, over HTTP

const WRANGLER = process.env.WRANGLER_JS || path.resolve(APP, '../../teapup-website-repo/admin/node_modules/wrangler/bin/wrangler.js');
const PORTAL = process.env.PORTAL || 'http://localhost:8787', ADMIN = process.env.ADMIN || 'http://localhost:8788';
function sql(command) {
  const out = execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', 'puppyconnection', '--local', '--persist-to', path.join(APP, '.state'),
    '--config', path.join(APP, 'portal/wrangler.jsonc'), '--json', '--command', command], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
}
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

async function part2() {
  const stamp = Date.now().toString(36);
  const id = `drafttest-${stamp}`, email = `drafts-${stamp}@breeders.test`, T = iso(Date.now() - 5 * DAY);
  const token = randomBytes(24).toString('hex');
  const hash = createHash('sha256').update(token).digest('hex');
  const was = sql("SELECT value FROM settings WHERE key = 'draft_reminder_on'")[0].value;
  sql(`INSERT INTO breeders (id, email, status, first_signin_at, created_at, updated_at) VALUES (${q(id)}, ${q(email)}, 'approved', ${q(T)}, ${q(T)}, ${q(T)})`);
  sql(`INSERT INTO breeder_profiles (breeder_id, business_name, updated_at) VALUES (${q(id)}, 'Draft Test Kennel', ${q(T)})`);
  const breed = sql('SELECT id FROM breeds LIMIT 1')[0].id;
  sql(`INSERT INTO litters (id, breeder_id, breed_id, born_on, created_at, updated_at) VALUES (${q(`L-${id}`)}, ${q(id)}, ${q(breed)}, '2026-11-01', ${q(T)}, ${q(T)})`);
  sql(`INSERT INTO puppies (id, breeder_id, litter_id, slug, name, sex, color, price_cents, created_at, updated_at) VALUES (${q(`p-${id}`)}, ${q(id)}, ${q(`L-${id}`)}, ${q(`pup-${id}`)}, 'Biscuit', 'female', 'Red', NULL, ${q(T)}, ${q(T)})`);
  sql(`INSERT INTO sessions (token_hash, breeder_id, created_at, expires_at, last_seen_at, email) VALUES (${q(hash)}, ${q(id)}, ${q(T)}, '2099-01-01T00:00:00Z', ${q(T)}, ${q(email)})`);
  const cookie = `pc_session=${token}`;
  const admin = (method, p, body) => fetch(ADMIN + p, { method, headers: { origin: ADMIN, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined })
    .then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }));
  try {
    sql("UPDATE settings SET value = '0' WHERE key = 'draft_reminder_on'");
    let r = await admin('POST', '/api/jobs/drafts/run', {});
    check('Run now with the switch off sends nothing', r.status === 200 && r.data.off === true && !sql(`SELECT 1 FROM dev_mailbox WHERE to_addr = ${q(email)}`).length, JSON.stringify(r.data));
    r = await admin('PUT', '/api/settings', { draft_reminder_on: '1', draft_reminder_first_days: '2', draft_reminder_repeat_days: '7' });
    check('the admin saves the three settings', r.status === 200 && r.data.some((s) => s.key === 'draft_reminder_on' && s.value === '1'), JSON.stringify(r.data));
    check('the admin refuses a bad value', (await admin('PUT', '/api/settings', { draft_reminder_repeat_days: '0' })).status === 400);
    r = await admin('POST', '/api/jobs/drafts/run', {});
    const got = sql(`SELECT subject, body FROM dev_mailbox WHERE to_addr = ${q(email)}`);
    check('Run now with the switch on sends the reminder to the test mailbox', r.status === 200 && got.length === 1 && got[0].subject === 'Biscuit is not on Puppy Connection yet', JSON.stringify({ r: r.data, got }));
    r = await admin('POST', '/api/jobs/drafts/run', {});
    check('a second Run now sends nothing twice', sql(`SELECT COUNT(*) AS n FROM dev_mailbox WHERE to_addr = ${q(email)}`)[0].n === 1, JSON.stringify(r.data));

    const tok = sql(`SELECT token FROM breeder_mail_prefs WHERE email = ${q(email)}`)[0].token;
    const page = await fetch(`${PORTAL}/draft-reminders/stop?t=${tok}`);
    check('opening the stop link changes nothing', page.status === 200 && /Stop draft reminders/.test(await page.text()) && !sql(`SELECT 1 FROM draft_reminder_stops WHERE email = ${q(email)}`).length);
    const one = await fetch(`${PORTAL}/draft-reminders/stop?t=${tok}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
    check('the one-click POST turns them off', one.status === 200 && sql(`SELECT 1 FROM draft_reminder_stops WHERE email = ${q(email)}`).length === 1);
    check('announcement emails are untouched', !sql(`SELECT announcements_off_at FROM breeder_mail_prefs WHERE email = ${q(email)}`)[0].announcements_off_at);
    const acct = await fetch(`${PORTAL}/api/account`, { headers: { cookie } }).then((x) => x.json());
    check('the Account page shows them off', acct.draft_reminders && acct.draft_reminders.on === false, JSON.stringify(acct.draft_reminders));
    const put = await fetch(`${PORTAL}/api/account/draft-reminders`, { method: 'PUT', headers: { cookie, origin: PORTAL, 'content-type': 'application/json' }, body: JSON.stringify({ on: true }) });
    check('the Account switch turns them back on', put.status === 200 && !sql(`SELECT 1 FROM draft_reminder_stops WHERE email = ${q(email)}`).length);
    const back = await fetch(`${PORTAL}/draft-reminders/stop`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `t=${tok}` });
    check('the stop page button turns them off again', back.status === 200 && sql(`SELECT 1 FROM draft_reminder_stops WHERE email = ${q(email)}`).length === 1);
    check('an unknown token is refused', (await fetch(`${PORTAL}/draft-reminders/stop?t=nope`)).status === 400);
    check('the Account switch needs a session', (await fetch(`${PORTAL}/api/account/draft-reminders`, { method: 'PUT', headers: { origin: PORTAL, 'content-type': 'application/json' }, body: '{"on":true}' })).status === 401);
  } finally {
    sql(`UPDATE settings SET value = ${q(was)} WHERE key = 'draft_reminder_on'`);
    for (const s of [`DELETE FROM sessions WHERE breeder_id = ${q(id)}`, `DELETE FROM photos WHERE breeder_id = ${q(id)}`, `DELETE FROM puppies WHERE breeder_id = ${q(id)}`,
      `DELETE FROM litters WHERE breeder_id = ${q(id)}`, `DELETE FROM breeder_profiles WHERE breeder_id = ${q(id)}`, `DELETE FROM draft_reminders WHERE breeder_id = ${q(id)}`,
      `DELETE FROM draft_reminder_stops WHERE email = ${q(email)}`, `DELETE FROM breeder_mail_prefs WHERE email = ${q(email)}`, `DELETE FROM breeders WHERE id = ${q(id)}`]) {
      try { sql(s); } catch (e) { console.log(`cleanup: ${s} failed`); }
    }
  }
}

await part1();
if (process.argv.includes('--http')) await part2();
console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
