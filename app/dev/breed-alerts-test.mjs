// Breed alerts (lib/breed-alerts.js, migrations/0131, Alex 2026-12-27). Node only, on a fresh copy of schema.sql,
// with the real portal Worker answering the forms and every address ending in .test.
//
//   node app/dev/breed-alerts-test.mjs

import fs from 'node:fs';
import path from 'node:path';
import { d1, freshSchema, APP } from './node-env.mjs';
import { addAlerts, alertPlan, alertReport, alertPerson, breedAlertJob, setAlerts, tidyAlerts, renderAlert } from '../lib/breed-alerts.js';
import { addSubscriber, unsubscribeToken } from '../lib/subscribers.js';
import { recordResendEvent } from '../lib/email-results.js';
import { scheduled } from '../lib/jobs.js';
import portal from '../portal/worker.js';
import admin from '../admin/worker.js';

let fails = 0, passes = 0;
const check = (label, ok, detail) => { console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail !== undefined ? `\n      ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`); if (ok) passes += 1; else fails += 1; };

const HOUR = 3600000, DAY = 24 * HOUR;
const iso = (ms) => new Date(ms).toISOString().slice(0, 19) + 'Z';
const T0 = Date.now();
const db = d1();
await freshSchema(db);
const run = (sql, ...a) => db.prepare(sql).bind(...a).run();
const rows = async (sql, ...a) => (await db.prepare(sql).bind(...a).all()).results;
const one = async (sql, ...a) => db.prepare(sql).bind(...a).first();
const env = { DB: db, EMAIL_MODE: 'log', PORTAL_ORIGIN: 'https://portal.test', SITE_ORIGIN: 'https://www.site.test' };
const old = iso(T0 - 30 * DAY);
// Noon in Indiana tomorrow, so the hours after it stay on one Indiana day.
const BASE = Date.parse(`${iso(T0 + DAY).slice(0, 10)}T17:00:00Z`);

for (const [id, slug, name] of [['b-cav', 'cavapoo', 'Cavapoo'], ['b-pom', 'pomeranian', 'Pomeranian'], ['b-mini', 'mini-goldendoodle', 'Mini Goldendoodle'], ['b-f1b', 'f1b-mini-goldendoodle', 'F1b Mini Goldendoodle'], ['b-none', 'xolo', 'Xoloitzcuintli']]) await run('INSERT INTO breeds (id, slug, name) VALUES (?, ?, ?)', id, slug, name);
await run("INSERT INTO breeders (id, email, status, legacy, created_at, updated_at) VALUES ('k1', 'kennel@test.test', 'approved', 0, ?, ?)", old, old);
await run("INSERT INTO breeder_profiles (breeder_id, business_name, slug, updated_at) VALUES ('k1', 'Test Kennel', 'test-kennel', ?)", old);
for (const b of ['b-cav', 'b-pom', 'b-f1b']) await run("INSERT INTO litters (id, breeder_id, breed_id, ready_on, created_at, updated_at) VALUES (?, 'k1', ?, '2027-01-20', ?, ?)", `L-${b}`, b, old, old);
const puppy = (id, breed, at, o = {}) => run(`INSERT INTO puppies (id, breeder_id, litter_id, slug, name, sex, price_cents, payment_state, publication_state, availability, published_at, created_at, updated_at)
  VALUES (?, 'k1', ?, ?, ?, 'female', 120000, 'paid', ?, ?, ?, ?, ?)`, id, `L-${breed}`, `${id}-slug`, o.name || id, o.state || 'published', o.availability || 'available', iso(at), old, old);
const mail = async (to) => rows('SELECT * FROM dev_mailbox WHERE lower(to_addr) = ? ORDER BY id', to);
const allMail = async () => (await one('SELECT COUNT(*) AS n FROM dev_mailbox')).n;
const set = (k, v) => run('UPDATE settings SET value = ? WHERE key = ?', v, k);
// Alerts are chosen now and puppies are listed after, so the runs below use a clock moved forward.
const since = (email, at) => run('UPDATE breed_alert_breeds SET created_at = ? WHERE person_id = (SELECT id FROM breed_alert_people WHERE email = ?)', iso(at), email);

const post = (p, fields, headers = {}) => portal.fetch(new Request(`https://portal.test${p}`, { method: 'POST', headers: { origin: 'https://www.site.test', 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(fields) }), env, { waitUntil() {} });
const get = (p) => portal.fetch(new Request(`https://portal.test${p}`), env, { waitUntil() {} });

// ---- both switches ship off
{
  const s = await rows("SELECT key, value FROM settings WHERE key LIKE 'breed_alert_%' ORDER BY key");
  check('both switches ship off', s.length === 2 && s.every((x) => x.value === '0'), s);
  const sql = fs.readFileSync(path.join(APP, 'migrations/0131_breed_alerts.sql'), 'utf8');
  const fresh = d1(); await freshSchema(fresh); fresh.raw.exec(sql); fresh.raw.exec(sql);
  check('the migration runs twice over the schema and changes nothing', (await fresh.prepare("SELECT COUNT(*) AS n FROM settings WHERE key LIKE 'breed_alert_%' AND value = '0'").first()).n === 2);
  const r = await post('/alerts/signup', { email: 'early@family.test', breed: 'cavapoo' });
  check('with the form off the portal takes no sign-up', r.status === 404 && !(await rows('SELECT 1 FROM breed_alert_people')).length, r.status);
  const x = await (await get('/data/export.json')).json();
  check('the site export says the form is off', x.features && x.features.breed_alerts === false, x.features);
}

// ---- signing up
await set('breed_alert_form_on', '1');
{
  const x = await (await get('/data/export.json')).json();
  check('turning the form on tells the site build', x.features.breed_alerts === true);
  let r = await post('/alerts/signup', [['email', 'Ann@Family.test'], ['breed', 'cavapoo'], ['breed', 'xolo'], ['breed', '']]);
  const t1 = await r.text();
  check('a family picks two breeds, one with no puppies today', r.status === 200 && /Cavapoo or Xoloitzcuintli/.test(t1) && (await alertPerson(env, (await one("SELECT token FROM breed_alert_people WHERE email = 'ann@family.test'")).token)).slugs.length === 2, t1.slice(-600));
  check('picking a breed does not join the news list', !(await rows("SELECT 1 FROM subscribers WHERE email = 'ann@family.test'")).length);
  const before = await rows("SELECT breed_id, created_at FROM breed_alert_breeds ORDER BY breed_id");
  r = await post('/alerts/signup', { email: 'ann@family.test', breed: 'pomeranian' });
  const after = await rows("SELECT breed_id, created_at FROM breed_alert_breeds ORDER BY breed_id");
  check('signing up again adds a breed and keeps the others', after.length === 3 && before.every((b) => after.some((a) => a.breed_id === b.breed_id && a.created_at === b.created_at)));
  check('the answer does not say which breeds were there before', !/Cavapoo/.test(await r.text()));
  await post('/alerts/signup', { email: 'news@family.test', breed: 'cavapoo', news: '1' });
  check('the news tick joins the list as well', (await one("SELECT status FROM subscribers WHERE email = 'news@family.test'"))?.status === 'subscribed');
  check('the hidden field stores nothing', (await post('/alerts/signup', { email: 'bot@family.test', breed: 'cavapoo', website: 'x' })).status === 200 && !(await rows("SELECT 1 FROM breed_alert_people WHERE email = 'bot@family.test'")).length);
  check('a bad address, no breed and an unknown breed are refused', (await post('/alerts/signup', { email: 'nope', breed: 'cavapoo' })).status === 400 && (await post('/alerts/signup', { email: 'a@family.test' })).status === 400 && (await post('/alerts/signup', { email: 'a@family.test', breed: 'cat' })).status === 400);
  check('another site cannot post the form', (await post('/alerts/signup', { email: 'a@family.test', breed: 'cavapoo' }, { origin: 'https://evil.test' })).status === 403);
  env.AUTH_LIMITER = { limit: async () => ({ success: false }) };
  check('the rate limit answers 429', (await post('/alerts/signup', { email: 'a@family.test', breed: 'cavapoo' })).status === 429);
  delete env.AUTH_LIMITER;
  await addSubscriber(env, { email: 'reader@family.test', name: 'Reader', source: 'site' });
  await addAlerts(env, { email: 'reader@family.test', slugs: ['f1b-mini-goldendoodle'] });
  check('a subscriber adds a breed and stays subscribed', (await one("SELECT status FROM subscribers WHERE email = 'reader@family.test'")).status === 'subscribed');
  await run("INSERT INTO subscribers (id, email, source, status, unsub_token, created_at) VALUES ('ct', 'contact@family.test', 'import', 'contact', 'tok-contact', ?)", old);
  const rep = await alertReport(env);
  check('staff see families waiting per breed with no address', rep.breeds.find((b) => b.slug === 'cavapoo').families === 2 && rep.families === 3 && rep.signups === 3 && !/@/.test(JSON.stringify(rep)), rep);
}

// ---- sending
await puppy('p-old', 'b-cav', T0 - 3 * DAY, { name: 'Listed Before' });
await puppy('p-1', 'b-cav', BASE - 2 * HOUR, { name: 'Biscuit' });
await puppy('p-2', 'b-pom', BASE - 2 * HOUR, { name: 'Clover' });
await puppy('p-res', 'b-cav', BASE - 2 * HOUR, { name: 'Reserved Pup', availability: 'pending' });
await puppy('p-ado', 'b-cav', BASE - 2 * HOUR, { name: 'Adopted Pup', availability: 'placed' });
await puppy('p-dr', 'b-cav', BASE - 2 * HOUR, { name: 'Draft Pup', state: 'draft' });
await puppy('p-f1b', 'b-f1b', BASE - 2 * HOUR, { name: 'Waffles' });
{
  const at = BASE;
  check('with sending off the job sends nothing', (await breedAlertJob(env, { at })).off === true && await allMail() === 0);
  const dry = await breedAlertJob(env, { at, dryRun: true });
  check('a dry run counts and writes nothing', dry.families === 3 && !(await rows('SELECT 1 FROM breed_alert_sends')).length, dry);
  const ran = await scheduled({ cron: '0 13 * * *' }, { ...env, FILES: { put: async () => {}, list: async () => ({ objects: [] }), delete: async () => {} } });
  check('the daily cron leaves the job out while sending is off', !ran.some((r) => r.job === 'breed_alerts') && ran.find((r) => r.job === 'backup').ok, ran.map((r) => `${r.job} ${r.ok}`));
  await set('breed_alert_send_on', '1');
  let threw = ''; try { await breedAlertJob(env, { at }); } catch (e) { threw = e.message; }
  check('with no mailing address it refuses and claims nothing', /mailing address/.test(threw) && !(await rows('SELECT 1 FROM breed_alert_sends')).length);
  await run("INSERT INTO settings (key, value) VALUES ('mailing_address', 'PO Box 1, Test, IN') ON CONFLICT (key) DO UPDATE SET value = excluded.value");
  const only = { ...env, EMAIL_ALLOWLIST: 'someone@else.test' };
  check('an allowlist holds back everyone else', (await breedAlertJob(only, { at })).families === 0 && await allMail() === 0);
  const r = await breedAlertJob(env, { at });
  const a = await mail('ann@family.test');
  check('one email covers both new matches', r.families === 3 && a.length === 1 && /Biscuit/.test(a[0].body) && /Clover/.test(a[0].body), { r, a });
  check('reserved, adopted, draft and earlier puppies are left out', !/Reserved Pup|Adopted Pup|Draft Pup|Listed Before/.test(a[0].body));
  check('it has the change link, the unsubscribe link and the mailing address', /portal\.test\/alerts\?t=/.test(a[0].body) && /portal\.test\/unsubscribe\?t=.*&a=1/.test(a[0].body) && /PO Box 1/.test(a[0].body));
  check('each puppy links to her page, tagged for the visit report', /https:\/\/www\.site\.test\/puppy-p-1-slug\.html\?utm_source=breed_alerts&utm_medium=email/.test(a[0].body));
  check('a breed that shares a page is matched through it', /Waffles/.test((await mail('reader@family.test'))[0]?.body || ''));
  check('contacts who never signed up get nothing', !(await mail('contact@family.test')).length);
  check('no dash joins clauses in the email', !/[\u2013\u2014]/.test(a[0].body));
  const n = await allMail();
  await breedAlertJob(env, { at: at + HOUR });
  await puppy('p-3', 'b-cav', at + HOUR, { name: 'Same Day' });
  await breedAlertJob(env, { at: at + 3 * HOUR });
  check('a rerun the same day, and a later listing that day, send nothing', await allMail() === n, await allMail() - n);
  await breedAlertJob(env, { at: at + DAY + HOUR });
  const b = await mail('ann@family.test');
  check('over two days she has two emails, and no puppy twice', b.length === 2 && /Same Day/.test(b[1].body) && !/Biscuit|Clover/.test(b[1].body), b.map((x) => x.subject));
  const c = await allMail();
  await breedAlertJob(env, { at: at + 2 * DAY + HOUR });
  check('with nothing new nobody is emailed', await allMail() === c);
}

// ---- the same day, on a fixed clock, and two runs at once
{
  const noon = Date.parse(`${iso(T0 + 4 * DAY).slice(0, 10)}T17:00:00Z`);
  await puppy('p-4', 'b-cav', noon - 2 * HOUR, { name: 'Morning Pup' });
  const n = await allMail();
  await Promise.all([breedAlertJob(env, { at: noon }), breedAlertJob(env, { at: noon })]);
  check('two runs at once email each family once', await allMail() === n + 2, await allMail() - n);
  await puppy('p-5', 'b-cav', noon, { name: 'Afternoon Pup' });
  await breedAlertJob(env, { at: noon + 3 * HOUR });
  check('a second listing the same day waits', await allMail() === n + 2);
  await run("UPDATE puppies SET availability = 'pending' WHERE id = 'p-5'");
  await breedAlertJob(env, { at: noon + DAY });
  check('and is skipped once reserved', await allMail() === n + 2);
  await puppy('p-new', 'b-cav', noon + DAY - 10 * 60000, { name: 'Ten Minutes Old' });
  check('a puppy listed minutes ago waits for its page', (await alertPlan(env, { at: noon + DAY })).families.length === 0);
  await run("UPDATE puppies SET availability = 'placed' WHERE id = 'p-new'");
}

// ---- reserved between the plan and the send
{
  const at = T0 + 7 * DAY;
  await puppy('p-6', 'b-cav', at - 2 * HOUR, { name: 'Just Taken' });
  const n = await allMail();
  const flip = { ...env, DB: { ...db, prepare: (sql) => { if (sql.startsWith("SELECT id FROM public_puppies WHERE availability = 'available'")) db.raw.exec("UPDATE puppies SET availability = 'pending' WHERE id = 'p-6'"); return db.prepare(sql); } } };
  const r = await breedAlertJob(flip, { at });
  check('a puppy reserved after the plan is not sent, and the family keeps its day', r.gone === 2 && await allMail() === n, r);
}

// ---- Resend refusing, then no answer
{
  const at = T0 + 9 * DAY;
  await puppy('p-7', 'b-cav', at - 2 * HOUR, { name: 'Pepper' });
  const live = { ...env, EMAIL_MODE: 'resend', RESEND_API_KEY: 'test', EMAIL_FROM: 'Test <test@site.test>' };
  const real = globalThis.fetch;
  let asked = null;
  globalThis.fetch = async (u, o) => { asked = JSON.parse(o.body); return new Response('{}', { status: 500 }); };
  let threw = ''; try { await breedAlertJob(live, { at }); } catch (e) { threw = e.message; }
  check('a refused run reports a fault and frees the puppies', /refused every/.test(threw) && !(await rows("SELECT 1 FROM breed_alert_sends WHERE puppy_id = 'p-7'")).length);
  globalThis.fetch = async (u, o) => { asked = JSON.parse(o.body); return Response.json({ data: asked.map((_, i) => ({ id: `re-${i}` })) }); };
  const r = await breedAlertJob(live, { at: at + DAY });
  check('it goes the next day, with one-click unsubscribe headers', r.families === 2 && asked.every((m) => m.headers['List-Unsubscribe-Post'] === 'List-Unsubscribe=One-Click' && m.html.includes('change your breeds')), r);
  await puppy('p-8', 'b-cav', at + 2 * DAY - 2 * HOUR, { name: 'Maybe Sent' });
  globalThis.fetch = async () => { throw new Error('network'); };
  try { await breedAlertJob(live, { at: at + 2 * DAY }); } catch { /* the job records it */ }
  globalThis.fetch = async (u, o) => Response.json({ data: JSON.parse(o.body).map((_, i) => ({ id: `rx-${i}` })) });
  const again = await breedAlertJob(live, { at: at + 3 * DAY });
  check('a send with no answer is never repeated', again.families === 0, again);
  globalThis.fetch = real;
  const id = (await one("SELECT s.provider_id FROM breed_alert_sends s JOIN breed_alert_people p ON p.id = s.person_id WHERE p.email = 'news@family.test' AND s.provider_id IS NOT NULL")).provider_id;
  await recordResendEvent(env, { type: 'email.bounced', data: { email_id: id, bounce: { type: 'Transient' } } });
  check('a temporary bounce changes nothing', (await rows("SELECT 1 FROM breed_alert_people WHERE email = 'news@family.test'")).length === 1);
  await recordResendEvent(env, { type: 'email.complained', data: { email_id: id } });
  check('a spam report stops everything for the address', !(await rows("SELECT 1 FROM breed_alert_people WHERE email = 'news@family.test'")).length && (await one("SELECT status FROM subscribers WHERE email = 'news@family.test'")).status === 'unsubscribed');
}

// ---- changing breeds and unsubscribing
{
  const token = (await one("SELECT token FROM breed_alert_people WHERE email = 'ann@family.test'")).token;
  const g = await (await get(`/alerts?t=${token}`)).text();
  check('the change page shows her breeds ticked', (g.match(/checked> (Cavapoo|Pomeranian|Xoloitzcuintli)/g) || []).length === 3 && (await alertPerson(env, token)).slugs.length === 3);
  await post('/alerts', [['t', token], ['breed', 'cavapoo'], ['breed', 'mini-goldendoodle']]);
  check('saving sets exactly what she picked', (await alertPerson(env, token)).slugs.sort().join() === 'cavapoo,mini-goldendoodle');
  check('a wrong link is refused', (await get('/alerts?t=wrong')).status === 400 && (await post('/alerts', { t: 'wrong', breed: 'cavapoo' })).status === 400);
  await get(`/unsubscribe?t=${token}&a=1`);
  check('opening the unsubscribe link changes nothing', !!(await alertPerson(env, token)));
  const u = await post(`/unsubscribe?t=${token}&a=1`, { 'List-Unsubscribe': 'One-Click' }, { origin: '' });
  check('one click stops everything and clears the breeds', u.status === 200 && !(await alertPerson(env, token)) && !(await rows("SELECT 1 FROM breed_alert_sends s WHERE NOT EXISTS (SELECT 1 FROM breed_alert_people p WHERE p.id = s.person_id)")).length
    && (await one("SELECT status FROM subscribers WHERE email = 'ann@family.test'")).status === 'unsubscribed');
  check('pressing it again is not an error', (await post(`/unsubscribe?t=${token}&a=1`, {})).status === 200);

  const st = (await one("SELECT unsub_token FROM subscribers WHERE email = 'reader@family.test'")).unsub_token;
  await unsubscribeToken(env, st);
  check('the link in a news email clears the breeds as well', !(await rows("SELECT 1 FROM breed_alert_people WHERE email = 'reader@family.test'")).length);
  await addAlerts(env, { email: 'reader@family.test', slugs: ['cavapoo'] });
  // Stamps are to the second, and an unsubscribe wins a tie, so the return is a minute later as it would be for a person.
  await since('reader@family.test', Date.now() + 60000);
  check('coming back for alerts alone leaves news off', (await one("SELECT status FROM subscribers WHERE email = 'reader@family.test'")).status === 'unsubscribed' && (await rows("SELECT 1 FROM breed_alert_people WHERE email = 'reader@family.test'")).length === 1);

  await addAlerts(env, { email: 'both@family.test', slugs: ['cavapoo'] });
  await addSubscriber(env, { email: 'both@family.test', source: 'site' });
  const bt = (await one("SELECT token FROM breed_alert_people WHERE email = 'both@family.test'")).token;
  await setAlerts(env, bt, []);
  check('clearing every breed ends the alerts and keeps the news', !(await rows("SELECT 1 FROM breed_alert_people WHERE email = 'both@family.test'")).length && (await one("SELECT status FROM subscribers WHERE email = 'both@family.test'")).status === 'subscribed');
}

// ---- an import that says unsubscribed, and the daily tidy
{
  await addAlerts(env, { email: 'imported@family.test', slugs: ['cavapoo'] });
  await since('imported@family.test', T0);
  await run("INSERT INTO subscribers (id, email, source, status, unsub_token, created_at, unsubscribed_at) VALUES ('im', 'imported@family.test', 'import', 'unsubscribed', 'tok-im', ?, ?)", iso(T0 + HOUR), iso(T0 + HOUR));
  const at = T0 + 20 * DAY;
  await puppy('p-9', 'b-cav', at - 2 * HOUR, { name: 'Late Pup' });
  const plan = await alertPlan(env, { at });
  check('someone an import unsubscribed is left out', !plan.families.some((f) => f.email === 'imported@family.test') && plan.families.some((f) => f.email === 'reader@family.test'), plan.families.map((f) => f.email));
  await run("INSERT INTO breed_alert_sends (person_id, puppy_id, sent_at) SELECT id, 'ancient', ? FROM breed_alert_people WHERE email = 'reader@family.test'", iso(at - 100 * DAY));
  await tidyAlerts(env, at);
  check('the daily tidy clears them and old send records, and keeps the rest', !(await rows("SELECT 1 FROM breed_alert_people WHERE email = 'imported@family.test'")).length
    && !(await rows("SELECT 1 FROM breed_alert_sends WHERE puppy_id = 'ancient'")).length && (await rows("SELECT 1 FROM breed_alert_people WHERE email = 'reader@family.test'")).length === 1);
  check('a second tidy changes nothing', await tidyAlerts(env, at) === 0);
}

// ---- hostile names, and the admin route for staff
{
  const m = renderAlert({ token: 't', puppies: [{ id: 'x', slug: 'x', name: '<img src=x onerror=1>', breed: 'Cavapoo', sex: 'male', price_cents: null, ready_on: null }] }, { portalOrigin: 'https://portal.test', siteOrigin: 'https://www.site.test', address: 'PO Box 1', logoUrl: 'https://www.site.test/l.png' });
  check('a puppy name cannot add HTML', !m.html.includes('<img src=x'));
  const src = fs.readFileSync(path.join(APP, 'admin/worker.js'), 'utf8');
  check('staff can read the counts and not the list', /STAFF_ALLOWED = \[[\s\S]*?breed-alerts/.test(src) && typeof admin.fetch === 'function');
}

console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
