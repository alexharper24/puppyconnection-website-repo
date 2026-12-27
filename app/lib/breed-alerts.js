// Breed alerts (Alex, 2026-12-27, migrations/0131). A family picks breeds on the site and gets an email when a
// puppy of one of them is listed.
//
//   sign-up       adds breeds and never removes any. General news is a separate tick on the form, and only that
//                 tick puts the address on the mailing list (lib/subscribers.js)
//   sending       the daily job sends at most one email per family per Indiana day, covering every new match. A
//                 puppy matches when it is available now, was first listed after the family picked its breed and
//                 within the last WINDOW_DAYS, and has not been sent to that family before
//   claiming      the day and the puppies are written before the email goes, so a rerun sends nothing twice. When
//                 Resend refuses an email the puppies are released for the next day. When a send fails with no
//                 answer they stay claimed, because the email may have gone
//   unsubscribe   the link in an alert and the link in a list email each stop everything and clear the breeds.
//                 The address stays in subscribers as unsubscribed, so an import cannot add it back
//
// Two settings, both off until Alex turns them on: breed_alert_form_on and breed_alert_send_on.

import { now, ulid, randomToken } from './util.js';
import { EMAIL_OK, clearAlertStmts } from './subscribers.js';
import { MERGED_BREEDS } from './merged-breeds.js';
import { deliver, mailingAddress } from './campaigns.js';
import { emailLogoUrl, layout } from './email-html.js';

const DAY = 86400000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 19) + 'Z';

export const MAX_BREEDS = 30;
export const WINDOW_DAYS = 7;       // a puppy listed longer ago than this is not news
export const SETTLE_MINUTES = 30;   // time for the site to publish the puppy's page before an email links to it
export const PEOPLE_PER_RUN = 1000; // ten requests to Resend. Anyone over it is first in line the next day
export const KEEP_SENDS_DAYS = 90;
const PER_REQUEST = 100;

const indianaDay = (ms) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Indiana/Indianapolis' }).format(ms);
const trim = (origin) => String(origin || '').replace(/\/+$/, '');

export const manageUrl = (portalOrigin, token) => `${trim(portalOrigin)}/alerts?t=${encodeURIComponent(token)}`;
export const alertUnsubscribeUrl = (portalOrigin, token) => `${trim(portalOrigin)}/unsubscribe?t=${encodeURIComponent(token)}&a=1`;

export async function alertSettings(env) {
  const { results } = await env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('breed_alert_form_on', 'breed_alert_send_on')").all();
  const v = Object.fromEntries(results.map((r) => [r.key, r.value]));
  return { form: v.breed_alert_form_on === '1', send: v.breed_alert_send_on === '1' };
}

// ------------------------------------------------------------------ choosing breeds

/** Every breed a family can pick. A breed that shares another's page is picked through that one. */
export async function alertBreeds(env) {
  const { results } = await env.DB.prepare('SELECT id, slug, name FROM breeds ORDER BY name COLLATE NOCASE').all();
  return results.filter((b) => !MERGED_BREEDS[b.slug]);
}

/** The breeds a form named, by slug, once each. Unknown names are dropped. */
function chosen(all, slugs) {
  const bySlug = new Map(all.map((b) => [b.slug, b]));
  const out = new Map();
  for (const s of slugs) {
    const b = bySlug.get(MERGED_BREEDS[s] || String(s || ''));
    if (b) out.set(b.id, b);
  }
  return [...out.values()];
}

/** Add breeds for an address. Breeds it already waits for keep their date. Answers { ok, breeds } or { ok: false, reason }. */
export async function addAlerts(env, { email, slugs }) {
  const e = String(email || '').trim().toLowerCase();
  if (!EMAIL_OK.test(e) || e.length > 200) return { ok: false, reason: 'email' };
  const breeds = chosen(await alertBreeds(env), slugs);
  if (!breeds.length) return { ok: false, reason: 'breeds' };
  if (breeds.length > MAX_BREEDS) return { ok: false, reason: 'many' };
  const t = now(), day = indianaDay(Date.parse(t));
  await env.DB.prepare('INSERT OR IGNORE INTO breed_alert_people (id, email, token, created_at) VALUES (?, ?, ?, ?)').bind(ulid(), e, randomToken(), t).run();
  const person = await env.DB.prepare('SELECT id FROM breed_alert_people WHERE email = ?').bind(e).first();
  const had = new Set((await env.DB.prepare('SELECT breed_id FROM breed_alert_breeds WHERE person_id = ?').bind(person.id).all()).results.map((r) => r.breed_id));
  const fresh = breeds.filter((b) => !had.has(b.id));
  if (had.size + fresh.length > MAX_BREEDS) return { ok: false, reason: 'many' };
  const count = (id) => env.DB.prepare('INSERT INTO breed_alert_signups (day, breed_id, n) VALUES (?, ?, 1) ON CONFLICT (day, breed_id) DO UPDATE SET n = n + 1').bind(day, id);
  if (fresh.length) {
    await env.DB.batch([
      ...fresh.map((b) => env.DB.prepare('INSERT OR IGNORE INTO breed_alert_breeds (person_id, breed_id, created_at) VALUES (?, ?, ?)').bind(person.id, b.id, t)),
      ...fresh.map((b) => count(b.id)),
      ...(had.size ? [] : [count('')]),
    ]);
  }
  return { ok: true, breeds: breeds.map((b) => b.name) };
}

/** The family a change link belongs to, with the slugs it waits for, or null. */
export async function alertPerson(env, token) {
  if (!token) return null;
  const p = await env.DB.prepare('SELECT id, email, token FROM breed_alert_people WHERE token = ?').bind(String(token)).first();
  if (!p) return null;
  const { results } = await env.DB.prepare('SELECT b.slug FROM breed_alert_breeds ab JOIN breeds b ON b.id = ab.breed_id WHERE ab.person_id = ?').bind(p.id).all();
  return { ...p, slugs: results.map((r) => r.slug) };
}

/** Set the breeds from the change page. A breed that stays keeps its date. With none left the alerts end, and the mailing list is untouched. */
export async function setAlerts(env, token, slugs) {
  const p = await alertPerson(env, token);
  if (!p) return { ok: false, reason: 'token' };
  const breeds = chosen(await alertBreeds(env), slugs);
  if (breeds.length > MAX_BREEDS) return { ok: false, reason: 'many' };
  if (!breeds.length) {
    await env.DB.batch(clearAlertStmts(env, p.email));
    return { ok: true, breeds: [], email: p.email };
  }
  const t = now(), marks = breeds.map(() => '?').join(',');
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM breed_alert_breeds WHERE person_id = ? AND breed_id NOT IN (${marks})`).bind(p.id, ...breeds.map((b) => b.id)),
    ...breeds.map((b) => env.DB.prepare('INSERT OR IGNORE INTO breed_alert_breeds (person_id, breed_id, created_at) VALUES (?, ?, ?)').bind(p.id, b.id, t)),
  ]);
  return { ok: true, breeds: breeds.map((b) => b.name), email: p.email };
}

// ------------------------------------------------------------------ stopping

/** Stop everything for an address that has alerts: clear them, and mark it unsubscribed on the mailing list. */
export function stopEverythingStmts(env, email) {
  const t = now();
  return [
    ...clearAlertStmts(env, email),
    env.DB.prepare(`INSERT INTO subscribers (id, email, status, unsub_token, created_at, unsubscribed_at) VALUES (?, ?, 'unsubscribed', ?, ?, ?)
      ON CONFLICT (email) DO UPDATE SET status = 'unsubscribed', unsubscribed_at = excluded.unsubscribed_at, name = NULL, source = NULL, import_batch = NULL, created_at = excluded.created_at
      WHERE subscribers.status != 'unsubscribed'`).bind(ulid(), email, randomToken(), t, t),
  ];
}

/** Unsubscribe by the token in an alert. Answers { email } or null when no family has it. */
export async function unsubscribeAlertToken(env, token) {
  const p = await env.DB.prepare('SELECT email FROM breed_alert_people WHERE token = ?').bind(String(token || '')).first();
  if (!p) return null;
  await env.DB.batch(stopEverythingStmts(env, p.email));
  return p;
}

/** The address an alert email went to, by the id Resend gave it, for bounces and spam reports (lib/email-results.js). */
export async function alertAddress(env, providerId) {
  const r = await env.DB.prepare('SELECT p.email FROM breed_alert_sends s JOIN breed_alert_people p ON p.id = s.person_id WHERE s.provider_id = ? LIMIT 1').bind(providerId).first();
  return r ? r.email : null;
}

// ------------------------------------------------------------------ sending

/**
 * Who a run would email now and about which puppies. Someone unsubscribed by an import or a restore after picking a
 * breed is left out here as well as by the unsubscribe itself. Fewest reads first: with no new puppy nothing else is read.
 */
export async function alertPlan(env, { at = Date.now() } = {}) {
  const { results: puppies } = await env.DB.prepare(
    `SELECT p.id, p.slug, p.name, p.sex, p.price_cents, p.published_at, l.ready_on, b.id AS breed_id, b.slug AS breed_slug, b.name AS breed
       FROM public_puppies p JOIN litters l ON l.id = p.litter_id JOIN breeds b ON b.id = l.breed_id
      WHERE p.availability = 'available' AND p.published_at > ? AND p.published_at <= ? ORDER BY b.name, p.published_at DESC, p.name`,
  ).bind(iso(at - WINDOW_DAYS * DAY), iso(at - SETTLE_MINUTES * 60000)).all();
  const day = indianaDay(at);
  if (!puppies.length) return { day, families: [], waiting: 0 };
  const idOf = Object.fromEntries((await env.DB.prepare('SELECT id, slug FROM breeds').all()).results.map((b) => [b.slug, b.id]));
  const byBreed = new Map();
  for (const p of puppies) {
    const id = idOf[MERGED_BREEDS[p.breed_slug]] || p.breed_id;
    byBreed.set(id, [...(byBreed.get(id) || []), p]);
  }
  const families = new Map();
  const ids = [...byBreed.keys()];
  for (let i = 0; i < ids.length; i += 80) {
    const part = ids.slice(i, i + 80);
    const { results } = await env.DB.prepare(
      `SELECT pe.id, pe.email, pe.token, pe.created_at, pe.last_day, ab.breed_id, ab.created_at AS since
         FROM breed_alert_breeds ab JOIN breed_alert_people pe ON pe.id = ab.person_id
        WHERE ab.breed_id IN (${part.map(() => '?').join(',')}) AND (pe.last_day IS NULL OR pe.last_day < ?)
          AND NOT EXISTS (SELECT 1 FROM subscribers s WHERE s.email = pe.email AND s.status = 'unsubscribed' AND s.unsubscribed_at >= ab.created_at)`,
    ).bind(...part, day).all();
    for (const r of results) {
      const f = families.get(r.id) || { id: r.id, email: r.email, token: r.token, last_day: r.last_day || '', created_at: r.created_at, puppies: [] };
      f.puppies.push(...byBreed.get(r.breed_id).filter((p) => p.published_at > r.since));
      families.set(r.id, f);
    }
  }
  const { results: sent } = await env.DB.prepare('SELECT person_id, puppy_id FROM breed_alert_sends WHERE sent_at > ?').bind(iso(at - KEEP_SENDS_DAYS * DAY)).all();
  const had = new Set(sent.map((s) => `${s.person_id} ${s.puppy_id}`));
  const due = [...families.values()].map((f) => ({ ...f, puppies: f.puppies.filter((p) => !had.has(`${f.id} ${p.id}`)) })).filter((f) => f.puppies.length)
    .sort((a, b) => a.last_day.localeCompare(b.last_day) || a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id));
  return { day, families: due.slice(0, PEOPLE_PER_RUN), waiting: Math.max(0, due.length - PEOPLE_PER_RUN) };
}

const longDate = (d) => new Date(`${d}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });
const list = (a) => (a.length < 2 ? a.join('') : `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`);

/** One family's email. */
export function renderAlert({ puppies, token }, { portalOrigin, siteOrigin, address, logoUrl }) {
  const breeds = [...new Set(puppies.map((p) => p.breed))];
  const one = puppies.length === 1;
  const subject = one ? `New ${puppies[0].breed} puppy: ${puppies[0].name}`
    : breeds.length <= 2 ? `New ${list(breeds)} puppies` : 'New puppies in the breeds you picked';
  const lead = one ? `A breeder just listed a ${puppies[0].breed} puppy on Puppy Connection.` : `Breeders just listed new puppies in ${breeds.length > 1 ? 'breeds' : 'the breed'} you asked us to watch.`;
  const items = puppies.map((p) => {
    const facts = [p.breed, p.sex ? String(p.sex).toLowerCase() : '', p.price_cents ? `$${(p.price_cents / 100).toLocaleString('en-US')}` : '', p.ready_on ? `ready ${longDate(p.ready_on)}` : ''].filter(Boolean).join(', ');
    return { name: p.name, facts, url: `${trim(siteOrigin)}/puppy-${encodeURIComponent(p.slug)}.html?utm_source=breed_alerts&utm_medium=email&utm_campaign=breed_alert` };
  });
  const close = 'These puppies were available when this email was sent. The breeder or their designated representative can tell you whether they still are.';
  const why = "You're getting this because you asked Puppy Connection to email you about these breeds.";
  const manage = manageUrl(portalOrigin, token), unsub = alertUnsubscribeUrl(portalOrigin, token);
  const text = `${lead}\n\n${items.map((i) => `${i.name}\n${i.facts}\n${i.url}`).join('\n\n')}\n\n${close}\n\n--\nPuppy Connection\n${address}\n\n${why}\nTo change your breeds, open this link:\n${manage}\nTo stop all Puppy Connection emails, open this link:\n${unsub}\n`;
  const html = layout({
    subject, heading: subject, preheader: items.map((i) => i.name).join(', ').slice(0, 140),
    blocks: [{ kind: 'p', lines: [lead] }, ...items.map((i) => ({ kind: 'card', ...i, label: `Meet ${i.name}` })), { kind: 'p', lines: [close] }],
    buttonLabel: '', signature: false, logoUrl,
    list: { address, why, unsub, stop: { lead: 'To stop all Puppy Connection emails,', link: 'unsubscribe here', after: '' }, manage: { lead: 'To pick different breeds,', link: 'change your breeds', url: manage } },
  });
  return { subject, text, html, headers: { 'List-Unsubscribe': `<${unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' } };
}

/** The daily job. dryRun reports what a run would send and writes nothing. */
export async function breedAlertJob(env, { at = Date.now(), dryRun = false } = {}) {
  const { send } = await alertSettings(env);
  if (!send && !dryRun) return { off: true };
  const plan = await alertPlan(env, { at });
  if (dryRun) return { dry_run: true, on: send, families: plan.families.length, waiting: plan.waiting };
  const address = await mailingAddress(env);
  if (!address) throw new Error('Breed alerts need the mailing address, which the law on marketing email requires. Nothing was sent.');
  const allow = (env.EMAIL_ALLOWLIST || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const families = plan.families.filter((f) => !allow.length || allow.includes(f.email.toLowerCase()));
  const out = { families: 0, puppies: 0, failed: 0, gone: 0, waiting: plan.waiting };
  const o = { portalOrigin: env.PORTAL_ORIGIN, siteOrigin: env.SITE_ORIGIN, address, logoUrl: emailLogoUrl(env) };
  const t = iso(at);
  for (let i = 0; i < families.length; i += PER_REQUEST) {
    // Read again just before each request, so a puppy reserved or adopted since the plan was made is left out.
    const open = new Set((await env.DB.prepare("SELECT id FROM public_puppies WHERE availability = 'available' AND published_at > ?").bind(iso(at - WINDOW_DAYS * DAY)).all()).results.map((r) => r.id));
    const group = [];
    for (const f of families.slice(i, i + PER_REQUEST)) {
      const puppies = f.puppies.filter((p) => open.has(p.id));
      if (!puppies.length) { out.gone += 1; continue; }
      // The claim is one conditional write, so two runs at once cannot both email this family today. A family that
      // unsubscribed since the plan was made has no row left to claim.
      const claim = await env.DB.prepare('UPDATE breed_alert_people SET last_day = ? WHERE id = ? AND (last_day IS NULL OR last_day < ?)').bind(plan.day, f.id, plan.day).run();
      if (claim.meta.changes !== 1) continue;
      for (let k = 0; k < puppies.length; k += 50) {
        await env.DB.batch(puppies.slice(k, k + 50).map((p) => env.DB.prepare('INSERT OR IGNORE INTO breed_alert_sends (person_id, puppy_id, sent_at) VALUES (?, ?, ?)').bind(f.id, p.id, t)));
      }
      group.push({ ...f, puppies });
    }
    if (!group.length) continue;
    const results = await deliver(env, group.map((f) => ({ to: f.email, ...renderAlert(f, o) })), 'breed_alert');
    const after = [];
    group.forEach((f, n) => {
      if (results[n].ok) {
        out.families += 1; out.puppies += f.puppies.length;
        if (results[n].id) after.push(env.DB.prepare('UPDATE breed_alert_sends SET provider_id = ? WHERE person_id = ? AND sent_at = ?').bind(results[n].id, f.id, t));
      } else {
        out.failed += 1;
        after.push(env.DB.prepare('DELETE FROM breed_alert_sends WHERE person_id = ? AND sent_at = ? AND provider_id IS NULL').bind(f.id, t));
      }
    });
    for (let k = 0; k < after.length; k += 50) await env.DB.batch(after.slice(k, k + 50));
  }
  // Resend refusing a whole run is a fault to look at, not a quiet day.
  if (out.failed && !out.families) throw new Error(`Resend refused every breed alert (${out.failed}). They are tried again tomorrow.`);
  return out;
}

// ------------------------------------------------------------------ the admin and the retention job

/** What staff see: families waiting for each breed, with no address, and sign-ups over the last 60 days. */
export async function alertReport(env, { at = Date.now() } = {}) {
  const s = await alertSettings(env);
  const since = indianaDay(at - 60 * DAY);
  const { results } = await env.DB.prepare(
    `SELECT b.id, b.slug, b.name, (SELECT COUNT(*) FROM breed_alert_breeds ab WHERE ab.breed_id = b.id) AS families,
            (SELECT COALESCE(SUM(n), 0) FROM breed_alert_signups g WHERE g.breed_id = b.id AND g.day >= ?) AS signups
       FROM breeds b WHERE b.id IN (SELECT breed_id FROM breed_alert_breeds UNION SELECT breed_id FROM breed_alert_signups WHERE day >= ?)
      ORDER BY families DESC, signups DESC, b.name`,
  ).bind(since, since).all();
  const n = async (sql, ...a) => (await env.DB.prepare(sql).bind(...a).first()).n;
  return {
    ...s, breeds: results, families: await n('SELECT COUNT(*) AS n FROM breed_alert_people'),
    signups: await n("SELECT COALESCE(SUM(n), 0) AS n FROM breed_alert_signups WHERE breed_id = '' AND day >= ?", since),
  };
}

/**
 * The daily tidy (lib/retention.js). Alerts of anyone unsubscribed since they picked their breeds, such as by an
 * import, are cleared, a row left with no breeds goes, and send records and alert emails in the log go after 90 days.
 */
export async function tidyAlerts(env, nowMs = Date.now()) {
  const old = iso(nowMs - KEEP_SENDS_DAYS * DAY);
  const r = await env.DB.batch([
    env.DB.prepare(`DELETE FROM breed_alert_breeds WHERE EXISTS (SELECT 1 FROM breed_alert_people p JOIN subscribers s ON s.email = p.email
      WHERE p.id = breed_alert_breeds.person_id AND s.status = 'unsubscribed' AND s.unsubscribed_at >= breed_alert_breeds.created_at)`),
    env.DB.prepare('DELETE FROM breed_alert_people WHERE created_at < ? AND NOT EXISTS (SELECT 1 FROM breed_alert_breeds b WHERE b.person_id = breed_alert_people.id)').bind(iso(nowMs - 3600000)),
    env.DB.prepare('DELETE FROM breed_alert_sends WHERE sent_at < ? OR NOT EXISTS (SELECT 1 FROM breed_alert_people p WHERE p.id = breed_alert_sends.person_id)').bind(old),
    env.DB.prepare("DELETE FROM email_log WHERE template = 'breed_alert' AND sent_at < ?").bind(old),
  ]);
  return r.reduce((n, x) => n + x.meta.changes, 0);
}
