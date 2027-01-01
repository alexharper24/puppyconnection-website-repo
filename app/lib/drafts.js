// Draft reminder emails (Amber via Alex, 2026-12-12, migrations/0115). Breeders save puppies as drafts and do
// not see that a draft is not on the site until it is paid for, so the daily job reminds them.
//
// A kennel is reminded when it is approved and not closed, and has a puppy saved as a draft, unpaid, not
// removed, not placed, not on an operator hold and not in an open checkout, made at least
// draft_reminder_first_days ago. The email lists every draft that meets those rules, the ones ready to pay for
// with the fee and the others with what each still needs, in the portal's own words (standing() in portal.js).
// After that a kennel gets one reminder each draft_reminder_repeat_days while any draft remains, and none once
// its drafts are listed or removed.
//
// Unpaid only. A refunded or disputed puppy back in draft is a choice the breeder or a family made.
// The send is claimed in draft_reminders before any email goes, so a rerun of the job in the same window sends
// nothing, and every person who signs in for the kennel gets a copy with their own stop link. An address in
// draft_reminder_stops gets none, and a kennel whose people have all stopped them is not claimed.
// Nothing is sent while draft_reminder_on is 0. dryRun reports what a run would send and writes nothing.

import { now, randomToken } from './util.js';
import { settings, auditStmt } from './store.js';
import { sendMail } from './mail.js';
import { payability } from './payments.js';
import { missingFacts } from './checks.js';
import { EMAIL_OK } from './subscribers.js';

const DAY = 86400000;
// The daily cron starts at 13:00 and its jobs run in turn, so a send lands a few minutes after the hour. Two hours'
// grace keeps the weekly reminder on the same morning each week instead of slipping a day.
const GRACE_MS = 2 * 3600000;
const iso = (ms) => new Date(ms).toISOString().slice(0, 19) + 'Z';
const CLOSED = 'EXISTS (SELECT 1 FROM account_requests r WHERE r.breeder_id = b.id AND r.withdrawn_at IS NULL AND r.resolved_at IS NOT NULL)';

export const draftStopUrl = (portalOrigin, token) => `${String(portalOrigin || '').replace(/\/+$/, '')}/draft-reminders/stop?t=${encodeURIComponent(token)}`;

export async function draftSettings(env) {
  const { results } = await env.DB.prepare("SELECT key, value FROM settings WHERE key IN ('draft_reminder_on', 'draft_reminder_first_days', 'draft_reminder_repeat_days')").all();
  const v = Object.fromEntries(results.map((r) => [r.key, r.value]));
  return {
    on: v.draft_reminder_on === '1',
    firstDays: Math.max(1, Number(v.draft_reminder_first_days || 2) || 2),
    repeatDays: Math.max(1, Number(v.draft_reminder_repeat_days || 7) || 7),
  };
}

/** What a draft still needs before it can be paid for, in the words standing() uses in the portal. */
export function draftNeeds(p, s, usable) {
  const needs = [];
  if (p.price_cents == null) needs.push('a price');
  if (!p.born_on) needs.push('a birth date on its litter');
  needs.push(...missingFacts(p));
  const short = s.minPhotos - usable;
  if (short > 0) needs.push(short === 1 ? (usable ? 'one more photo' : 'a photo') : `${short} more photos`);
  return needs;
}

/** The kennels a run would remind now, each with its drafts and the addresses it goes to. */
export async function draftReminderPlan(env, { at = Date.now() } = {}) {
  const ds = await draftSettings(env);
  const s = await settings(env);
  const t = iso(at);
  const { results: drafts } = await env.DB.prepare(
    `SELECT p.id, p.name, p.breeder_id, p.litter_id, l.born_on, p.sex, p.color, p.price_cents, p.created_at, p.publication_state, p.operator_hold, p.inactive_stage, p.expires_at,
            COALESCE(bp.business_name, '') AS business,
            (SELECT COUNT(*) FROM photos ph WHERE ph.puppy_id = p.id AND (ph.quality IS NULL OR ph.quality IN ('pass','pending'))) AS usable
       FROM puppies p JOIN breeders b ON b.id = p.breeder_id JOIN litters l ON l.id = p.litter_id
       LEFT JOIN breeder_profiles bp ON bp.breeder_id = b.id
      WHERE p.publication_state = 'draft' AND p.payment_state = 'unpaid' AND p.operator_hold = 0 AND p.availability != 'placed'
        AND l.archived_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM puppy_holds h WHERE h.puppy_id = p.id AND h.expires_at > ?)
        AND b.status = 'approved' AND NOT ${CLOSED} AND (b.legacy = 0 OR b.first_signin_at IS NOT NULL)
      ORDER BY p.breeder_id, p.created_at, p.name`,
  ).bind(t).all();
  const firstBy = iso(at - ds.firstDays * DAY);
  const repeatBy = iso(at - ds.repeatDays * DAY + GRACE_MS);
  const sent = Object.fromEntries((await env.DB.prepare('SELECT breeder_id, last_sent_at, sends FROM draft_reminders').all()).results.map((r) => [r.breeder_id, r]));
  const stopped = new Set((await env.DB.prepare('SELECT lower(email) AS email FROM draft_reminder_stops').all()).results.map((r) => r.email));

  const kennels = new Map();
  for (const p of drafts) {
    const k = kennels.get(p.breeder_id) || { breeder_id: p.breeder_id, business: p.business, oldest: p.created_at, ready: [], waiting: [] };
    if (p.created_at < k.oldest) k.oldest = p.created_at;
    const block = await payability(env, p, s, p.usable, null);
    if (!block) k.ready.push({ id: p.id, name: p.name });
    else {
      const needs = draftNeeds(p, s, p.usable);
      k.waiting.push({ id: p.id, name: p.name, needs: needs.length ? `Before it can be paid for, it needs ${needs.join(' and ')}.` : block });
    }
    kennels.set(p.breeder_id, k);
  }

  const due = [], skipped = { too_new: 0, sent_recently: 0, all_stopped: 0 };
  for (const k of kennels.values()) {
    if (k.oldest > firstBy) { skipped.too_new += 1; continue; }
    const last = sent[k.breeder_id];
    if (last && last.last_sent_at > repeatBy) { skipped.sent_recently += 1; continue; }
    const people = await kennelAddresses(env, k.breeder_id);
    k.to = people.filter((e) => !stopped.has(e));
    k.stopped = people.length - k.to.length;
    if (!k.to.length) { skipped.all_stopped += 1; continue; }
    k.sends = last ? last.sends : 0;
    due.push(k);
  }
  return { settings: ds, fee_cents: s.feeCents, at: t, repeat_by: repeatBy, kennels: due, skipped };
}

/** Everyone who signs in for the kennel: the main contact and each person who accepted, once each, lower case. */
async function kennelAddresses(env, breederId) {
  const { results } = await env.DB.prepare(
    `SELECT lower(trim(email)) AS email FROM breeders WHERE id = ?
     UNION SELECT lower(trim(email)) FROM breeder_members WHERE breeder_id = ? AND awaiting_accept = 0`,
  ).bind(breederId, breederId).all();
  return [...new Set(results.map((r) => r.email).filter((e) => e && EMAIL_OK.test(e)))];
}

/** The daily job. */
export async function draftReminderJob(env, { portalOrigin = env.PORTAL_ORIGIN || '', dryRun = false, at = Date.now() } = {}) {
  const plan = await draftReminderPlan(env, { at });
  const summary = { kennels: plan.kennels.length, puppies: plan.kennels.reduce((n, k) => n + k.ready.length + k.waiting.length, 0),
    emails: plan.kennels.reduce((n, k) => n + k.to.length, 0), ...plan.skipped };
  if (dryRun) return { dry_run: true, on: plan.settings.on, ...summary, plan };
  if (!plan.settings.on) return { off: true, would_remind: summary.kennels };
  const portal = String(portalOrigin).replace(/\/+$/, '');
  let reminded = 0, emails = 0, puppies = 0;
  // One time for the run, the same one the plan measured against, so the next run's week counts from it.
  const t = plan.at;
  for (const k of plan.kennels) {
    const n = k.ready.length + k.waiting.length;
    // The claim is one conditional write, so two runs at once, or a rerun, cannot both send to this kennel.
    const claim = await env.DB.prepare(
      `INSERT INTO draft_reminders (breeder_id, first_sent_at, last_sent_at, sends, last_puppies) VALUES (?, ?, ?, 1, ?)
       ON CONFLICT (breeder_id) DO UPDATE SET last_sent_at = excluded.last_sent_at, sends = draft_reminders.sends + 1, last_puppies = excluded.last_puppies
       WHERE draft_reminders.last_sent_at <= ?`,
    ).bind(k.breeder_id, t, t, n, plan.repeat_by).run();
    if (claim.meta.changes < 1) continue;
    await env.DB.batch([
      ...k.to.map((e) => env.DB.prepare('INSERT OR IGNORE INTO breeder_mail_prefs (email, token, created_at) VALUES (?, ?, ?)').bind(e, randomToken(), t)),
      auditStmt(env, 'system', 'draft reminders', 'listing.draft_reminder', 'breeder', k.breeder_id, null, { puppies: n, people: k.to.length }),
    ]);
    const tokens = Object.fromEntries((await env.DB.prepare(`SELECT lower(email) AS email, token FROM breeder_mail_prefs WHERE lower(email) IN (${k.to.map(() => '?').join(',')})`)
      .bind(...k.to).all()).results.map((r) => [r.email, r.token]));
    for (const e of k.to) {
      await sendMail(env, e, 'draft_reminder', {
        ready: k.ready, waiting: k.waiting, feeCents: plan.fee_cents, portalUrl: `${portal}/#/`, stopUrl: draftStopUrl(portal, tokens[e]),
      });
      emails += 1;
    }
    reminded += 1; puppies += n;
  }
  return { reminded, emails, puppies, ...plan.skipped };
}

/** Whether an address gets draft reminders, for the portal's Account page. */
export async function draftRemindersOn(env, email) {
  return !(await env.DB.prepare('SELECT 1 FROM draft_reminder_stops WHERE email = ?').bind(String(email || '')).first());
}

/** Turn draft reminders on or off for an address. Returns true when something changed. */
export async function setDraftReminders(env, email, on, actor) {
  const addr = String(email || '').trim().toLowerCase();
  const was = await draftRemindersOn(env, addr);
  if (was === on) return false;
  await env.DB.batch([
    on ? env.DB.prepare('DELETE FROM draft_reminder_stops WHERE email = ?').bind(addr)
      : env.DB.prepare('INSERT OR IGNORE INTO draft_reminder_stops (email, stopped_at) VALUES (?, ?)').bind(addr, now()),
    auditStmt(env, actor.type, actor.email, on ? 'draft_reminders.on' : 'draft_reminders.off', 'breeder_mail', addr, null, null),
  ]);
  return true;
}
