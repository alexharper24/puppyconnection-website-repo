// Sending to the mailing list (migrations/0012_campaigns.sql). The admin starts a send and runs
// the first batches at once; the portal's 15-minute cron (lib/jobs.js, the campaigns job) runs
// the rest. The free Workers plan allows 50 outside requests a run, and one request to the email
// service carries up to 100 emails, so a run sends at most BATCHES x 100.
//
// Every email carries the subscriber's own one-click unsubscribe link in its text and in the
// List-Unsubscribe and List-Unsubscribe-Post headers (RFC 8058), which Gmail and Yahoo require of
// bulk senders, and Puppy Connection's mailing address, which the CAN-SPAM Act requires of a
// commercial email. A send cannot start until the mailing address is set.

import { now, randomToken } from './util.js';
import { unsubscribeUrl, EMAIL_OK, FAMILY_LIST } from './subscribers.js';
import { campaignHtml, emailLogoUrl } from './email-html.js';

export const PER_REQUEST = 100;

// Whom a send goes to (launch workplan C5, Alex 2026-10-19). Subscribers only, or every contact who
// has not unsubscribed, because the list also works as a mailing service for announcements such as
// the new site. An unsubscribed address is in neither, and the unsubscribe link in every email
// works the same for a contact as for a subscriber. A send to selected people (migrations/0092, Alex
// 2026-11-05) reaches the people ticked on the draft in campaign_picks who are on the list or never
// subscribed, so ticking someone who unsubscribed never reaches them.
export const AUDIENCES = { subscribers: ['subscribed'], all: ['subscribed', 'contact'], selected: ['subscribed', 'contact'] };
export function audienceOf(v) {
  if (v === undefined || v === null || v === '') return 'subscribers';
  if (!AUDIENCES[v]) throw new Error(`Unknown audience ${v}.`);
  return v;
}

// ---------- breeder emails (migrations/0108, Alex 2026-12-05) ----------
//
// 'breeders' reaches everyone who signs in for an approved kennel, and 'breeder' the people who sign in for one
// kennel, named in campaign_kennel. A kennel still signing up, waiting for approval, declined, suspended or closed
// is not in 'breeders'. Each address gets one copy however many kennels it signs in for, and an address that turned
// announcement emails off (breeder_mail_prefs) gets none. The audience is set when the draft is made, so a breeder
// email can never go to the mailing list and a list email can never go to breeders.
export const BREEDER_AUDIENCES = ['breeders', 'breeder'];
export const isBreederAudience = (a) => BREEDER_AUDIENCES.includes(a);

/** The link in every breeder email that stops announcement emails, and nothing else, for that address. */
export const breederStopUrl = (portalOrigin, token) => `${String(portalOrigin || '').replace(/\/+$/, '')}/breeder-emails/stop?t=${encodeURIComponent(token)}`;

const CLOSED = 'EXISTS (SELECT 1 FROM account_requests r WHERE r.breeder_id = b.id AND r.withdrawn_at IS NULL AND r.resolved_at IS NOT NULL)';

/**
 * Who a breeder email reaches now: { people: [{ email, name, kennel, breeder_id }], opted_out }. A kennel's main
 * contact and every person added to it who has accepted, one entry per address. The name is the person's own where
 * one is stored, and kennel is the first kennel the address signs in for, used in the greeting when there is no name.
 */
export async function breederRecipients(env, breederId = null) {
  const scope = breederId ? 'b.id = ?' : `b.status = 'approved' AND NOT ${CLOSED}`;
  const { results } = await env.DB.prepare(
    `SELECT lower(trim(b.email)) AS email, p.contact_name AS name, COALESCE(p.business_name, '') AS kennel, b.id AS breeder_id, 0 AS ord, b.created_at AS at
       FROM breeders b LEFT JOIN breeder_profiles p ON p.breeder_id = b.id WHERE ${scope}
     UNION ALL
     SELECT lower(trim(m.email)), m.name, COALESCE(p.business_name, ''), b.id, 1, m.added_at
       FROM breeder_members m JOIN breeders b ON b.id = m.breeder_id LEFT JOIN breeder_profiles p ON p.breeder_id = b.id
      WHERE m.awaiting_accept = 0 AND ${scope}
     ORDER BY 1, 5, 6`,
  ).bind(...(breederId ? [breederId, breederId] : [])).all();
  const off = new Set((await env.DB.prepare('SELECT lower(email) AS email FROM breeder_mail_prefs WHERE announcements_off_at IS NOT NULL').all())
    .results.map((r) => r.email));
  const seen = new Map(), stopped = new Set();
  for (const r of results) {
    if (!r.email || !EMAIL_OK.test(r.email)) continue;
    if (off.has(r.email)) { stopped.add(r.email); continue; }
    const name = String(r.name || '').trim();
    const had = seen.get(r.email);
    if (!had) seen.set(r.email, { email: r.email, name, kennel: String(r.kennel || '').trim(), breeder_id: r.breeder_id });
    else if (!had.name && name) had.name = name;
  }
  return { people: [...seen.values()], opted_out: stopped.size };
}

/** The kennel a one-kennel breeder email goes to, or null. */
export async function campaignKennel(env, campaignId) {
  return env.DB.prepare('SELECT breeder_id, kennel FROM campaign_kennel WHERE campaign_id = ?').bind(campaignId).first();
}
const statusList = (audience) => AUDIENCES[audienceOf(audience)].map((x) => `'${x}'`).join(', ');

// Named mailing lists (migrations/0109, Alex 2026-12-09). A list email goes to one list, the family list unless the
// draft names another, and every audience above is read within that list, so a send to the family list never
// reaches a prospect list and the reverse. campaigns.list_id NULL is the family list.
export const campaignList = (c) => (c && c.list_id) || FAMILY_LIST;

/** How many people a send to this audience on this list would reach now. A selected send counts the draft's picks on the list. */
export async function audienceCount(env, audience, campaignId, listId = FAMILY_LIST) {
  if (audienceOf(audience) === 'selected') {
    const { n } = await env.DB.prepare(`SELECT COUNT(*) AS n FROM campaign_picks p JOIN subscribers s ON s.id = p.subscriber_id
      WHERE p.campaign_id = ? AND s.list_id = ? AND s.status IN (${statusList('selected')})`).bind(campaignId || '', listId).first();
    return n;
  }
  const { n } = await env.DB.prepare(`SELECT COUNT(*) AS n FROM subscribers WHERE list_id = ? AND status IN (${statusList(audience)})`).bind(listId).first();
  return n;
}
export const BATCHES = 4;

/** D1 batches kept to 50 statements each. */
async function batchAll(env, stmts) { for (let i = 0; i < stmts.length; i += 50) await env.DB.batch(stmts.slice(i, i + 50)); }

export async function mailingAddress(env) {
  const r = await env.DB.prepare("SELECT value FROM settings WHERE key = 'mailing_address'").first();
  return r ? String(r.value).trim() : '';
}

// What a test copy says in its text part while no mailing address is set. The HTML part leaves the
// address out instead, because Alex took the postal-address placeholder out of the design (2026-10-25).
export const ADDRESS_NOT_SET = '(mailing address not set yet)';

// ---------- what the editor lets Amber write (Alex, 2026-11-05) ----------
//
// The editor shows plain words in braces, never code. {first name} is the first word of the
// person's stored name, and {first name or friend} names the word used when no name is stored.
// A picture is a line of its own, {picture <id>: what the picture shows}, where the id names the
// file the admin stored in R2 under email/<id> and the words after the colon are its alt text.
// The portal serves it at PORTAL_ORIGIN/email-image/<id>, a full https address a mail client can
// load. A picture is never deleted, because a sent email keeps pointing at it.

export const NAME_FALLBACK = 'there';
const FIRST_NAME = /\{\s*first name(?:\s+or\s+([^{}\n]{1,40}?))?\s*\}/gi;
const PICTURE = /^\{\s*picture\s+([0-9A-Za-z]{10,40})\s*:\s*([^{}\n]{0,300}?)\s*\}$/i;
const ANY_FIELD = /\{[^{}\n]{0,80}\}/g;
const TITLES = /^(mr|mrs|ms|miss|mx|dr)\.?$/i;

/** The first name to greet someone by, from a stored name that may be empty or a full name. '' when there is none. */
export function firstName(name) {
  let s = String(name || '').trim();
  if (!s || s.includes('@')) return '';
  // "Smith, Mary", as some exports write it.
  if (/^[^,\s]+,\s*\S/.test(s)) s = s.slice(s.indexOf(',') + 1).trim();
  const word = s.split(/\s+/)[0];
  if (TITLES.test(word)) return '';
  const w = word.replace(/[^\p{L}'\u2019-]/gu, '');
  if (w.replace(/[^\p{L}]/gu, '').length < 2) return '';
  // "mary" and "MARY" read as Mary. A name already in mixed case, such as McKenzie, keeps its own.
  if (w !== w.toLowerCase() && w !== w.toUpperCase()) return w;
  return w.toLowerCase().replace(/(^|[-'\u2019])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
}

/** Fill in {first name} for one person. A breeder email falls back to the kennel name when no name is stored. */
export function personalize(text, name, kennel = '') {
  const first = firstName(name) || String(kennel || '').trim();
  return String(text).replace(FIRST_NAME, (m, alt) => first || (alt ? alt.trim() : NAME_FALLBACK));
}

/** The picture a line names, as { id, alt }, or null. */
export function pictureLine(line) {
  const m = PICTURE.exec(String(line).trim());
  return m ? { id: m[1], alt: m[2].trim() } : null;
}

/** Every picture id the email names, so a send can check each file is there. */
export function pictureIds(body) {
  return String(body).split(/\r?\n/).map(pictureLine).filter(Boolean).map((p) => p.id);
}

export function pictureUrl(portalOrigin, id) { return `${String(portalOrigin || '').replace(/\/+$/, '')}/email-image/${id}`; }

/** Anything in braces the email cannot fill in, such as {last name}, so the editor can say so before it goes out. */
export function unknownFields(...texts) {
  const out = [];
  for (const t of texts) {
    for (const line of String(t || '').split(/\r?\n/)) {
      if (pictureLine(line)) continue;
      for (const m of line.replace(FIRST_NAME, '').matchAll(ANY_FIELD)) if (!out.includes(m[0])) out.push(m[0]);
    }
  }
  return out;
}

/**
 * The email one person receives. status is theirs on the list, which sets the reason line, and
 * name is their stored name, for {first name}. The text part says what each picture shows, and
 * the html part is design B (lib/email-html.js) with each picture at its full address, and with
 * the author's own greeting shown as the opening line when the email starts with one.
 */
export function renderCampaign(c, { token, portalOrigin, address, status = 'subscribed', logoUrl, name = '', kind = 'list', kennel = '' }) {
  const breeder = kind === 'breeder';
  // The link names the email it came in, so an unsubscribe counts against that email (lib/email-results.js).
  const link = breeder ? breederStopUrl(portalOrigin, token) : unsubscribeUrl(portalOrigin, token);
  const unsub = c.id && token !== 'test-copy' ? `${link}&c=${encodeURIComponent(c.id)}` : link;
  const body = personalize(String(c.body).replace(/\r\n/g, '\n').trim(), name, breeder ? kennel : '');
  const subject = personalize(c.subject, name, breeder ? kennel : '');
  const why = breeder
    ? (kennel ? `You're getting this because you sign in to Puppy Connection for ${kennel}.` : "You're getting this because you sign in to Puppy Connection as a breeder.")
    : status === 'contact' ? "You're getting this because you have been in touch with Puppy Connection." : "You're getting this because you signed up for Puppy Connection emails.";
  const textBody = body.split('\n').map((l) => { const p = pictureLine(l); return p ? (p.alt ? `[Picture: ${p.alt}]` : '[Picture]') : l; }).join('\n');
  const text = `${textBody}\n\n--\nPuppy Connection\n${address}\n\n${why} `
    + (breeder ? `To stop announcement emails like this one, open this link:\n${unsub}\n${BREEDER_STILL}\n` : `To stop getting them, open this link:\n${unsub}\n`);
  const picture = (line) => { const p = pictureLine(line); return p ? { src: pictureUrl(portalOrigin, p.id), alt: p.alt } : null; };
  const html = campaignHtml({ subject, body, address: address === ADDRESS_NOT_SET ? '' : address, why, unsub, logoUrl, picture,
    stop: breeder ? { lead: 'To stop announcement emails like this one,', link: 'turn them off here', after: BREEDER_STILL } : null });
  return {
    subject,
    text,
    html,
    headers: { 'List-Unsubscribe': `<${unsub}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  };
}

// What the footer of a breeder email promises still comes after announcements are turned off.
export const BREEDER_STILL = 'Emails about your account, payments and listings still come.';

/** Queue one row per person in the audience on the list and mark the campaign sending. Returns the count. */
export async function startCampaign(env, id, audience = 'subscribers', listId = FAMILY_LIST) {
  const t = now();
  const a = audienceOf(audience);
  const r = await env.DB.batch([
    a === 'selected'
      ? env.DB.prepare(`INSERT OR IGNORE INTO campaign_sends (campaign_id, subscriber_id, status)
          SELECT ?, s.id, 'pending' FROM campaign_picks p JOIN subscribers s ON s.id = p.subscriber_id
           WHERE p.campaign_id = ? AND s.list_id = ? AND s.status IN (${statusList(a)})`).bind(id, id, listId)
      : env.DB.prepare(`INSERT OR IGNORE INTO campaign_sends (campaign_id, subscriber_id, status)
          SELECT ?, id, 'pending' FROM subscribers WHERE list_id = ? AND status IN (${statusList(a)})`).bind(id, listId),
    env.DB.prepare("UPDATE campaigns SET status = 'sending', audience = ?, list_id = ?, send_started_at = ?, updated_at = ? WHERE id = ? AND status = 'draft'")
      .bind(a, listId === FAMILY_LIST ? null : listId, t, t, id),
  ]);
  if (r[1].meta.changes !== 1) throw new Error('That email has already been sent or is sending.');
  // Its results start at zero, so the history shows figures for it (migrations/0111).
  await env.DB.prepare('INSERT OR IGNORE INTO campaign_results (campaign_id) VALUES (?)').bind(id).run();
  const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM campaign_sends WHERE campaign_id = ?').bind(id).first();
  await env.DB.prepare('UPDATE campaigns SET total = ? WHERE id = ?').bind(n, id).run();
  return n;
}

/**
 * Queue a breeder email: one row per address the audience reaches now, each address given its own stop link the
 * first time, then mark it sending. Returns the count.
 */
export async function startBreederCampaign(env, id) {
  const c = await env.DB.prepare('SELECT id, status, audience FROM campaigns WHERE id = ?').bind(id).first();
  if (!c || !isBreederAudience(c.audience)) throw new Error('That is not a breeder email.');
  if (c.status !== 'draft') throw new Error('That email has already been sent or is sending.');
  const k = c.audience === 'breeder' ? await campaignKennel(env, id) : null;
  if (c.audience === 'breeder' && !k) throw new Error('That email names no kennel.');
  const { people } = await breederRecipients(env, k ? k.breeder_id : null);
  if (!people.length) throw new Error('Nobody would get that email.');
  const t = now();
  await batchAll(env, people.flatMap((p) => [
    env.DB.prepare('INSERT OR IGNORE INTO breeder_mail_prefs (email, token, created_at) VALUES (?, ?, ?)').bind(p.email, randomToken(), t),
    env.DB.prepare("INSERT OR IGNORE INTO breeder_campaign_sends (campaign_id, email, name, kennel, breeder_id, status) VALUES (?, ?, ?, ?, ?, 'pending')")
      .bind(id, p.email, p.name || null, p.kennel || null, p.breeder_id),
  ]));
  const r = await env.DB.prepare("UPDATE campaigns SET status = 'sending', send_started_at = ?, updated_at = ? WHERE id = ? AND status = 'draft'").bind(t, t, id).run();
  if (r.meta.changes !== 1) throw new Error('That email has already been sent or is sending.');
  await env.DB.prepare('INSERT OR IGNORE INTO campaign_results (campaign_id) VALUES (?)').bind(id).run();
  const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM breeder_campaign_sends WHERE campaign_id = ?').bind(id).first();
  await env.DB.prepare('UPDATE campaigns SET total = ? WHERE id = ?').bind(n, id).run();
  return n;
}

export async function deliver(env, messages, template = 'campaign') {
  const mode = env.EMAIL_MODE;
  if (mode === 'log') {
    const t = now();
    await batchAll(env, messages.flatMap((m) => [
      env.DB.prepare('INSERT INTO dev_mailbox (to_addr, subject, body, link, sent_at) VALUES (?, ?, ?, ?, ?)').bind(m.to, m.subject, m.text, null, t),
      env.DB.prepare("INSERT INTO email_log (to_addr, template, sent_at, status) VALUES (?, ?, ?, 'logged')").bind(m.to, template, t),
    ]));
    return messages.map(() => ({ ok: true, id: null }));
  }
  if (mode === 'resend') {
    if (!env.RESEND_API_KEY || !env.EMAIL_FROM) throw new Error('Email is set to resend but RESEND_API_KEY or EMAIL_FROM is missing.');
    const res = await fetch('https://api.resend.com/emails/batch', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify(messages.map((m) => ({ from: env.EMAIL_FROM, to: [m.to], subject: m.subject, text: m.text, html: m.html, headers: m.headers, ...(env.EMAIL_REPLY_TO ? { reply_to: env.EMAIL_REPLY_TO } : {}) }))),
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) return messages.map(() => ({ ok: false, error: `refused ${res.status}` }));
    const ids = (out.data || []).map((d) => d.id);
    const t = now();
    await batchAll(env, messages.map((m, i) => env.DB.prepare("INSERT INTO email_log (to_addr, template, sent_at, provider_id, status) VALUES (?, ?, ?, ?, 'sent')").bind(m.to, template, t, ids[i] || null)));
    return messages.map((m, i) => ({ ok: true, id: ids[i] || null }));
  }
  throw new Error(`EMAIL_MODE "${mode || ''}" is not set up, so nothing was sent.`);
}

/** Where a campaign's send rows live and how each row is checked and drawn: list emails or breeder emails. */
function sendSource(c) {
  if (isBreederAudience(c.audience)) {
    return {
      table: 'breeder_campaign_sends', key: 'email', template: 'breeder_campaign',
      pending: `SELECT bs.email AS k, bs.email, bs.name, bs.kennel, p.token, p.announcements_off_at AS off_at FROM breeder_campaign_sends bs
                  LEFT JOIN breeder_mail_prefs p ON p.email = bs.email WHERE bs.campaign_id = ? AND bs.status = 'pending' LIMIT ?`,
      may: (r) => !!r.token && !r.off_at,
      render: (r) => ({ token: r.token, name: r.name, kind: 'breeder', kennel: r.kennel || '' }),
    };
  }
  const may = AUDIENCES[audienceOf(c.audience)], list = campaignList(c);
  return {
    table: 'campaign_sends', key: 'subscriber_id', template: 'campaign',
    pending: `SELECT cs.subscriber_id AS k, s.email, s.name, s.status, s.unsub_token, s.list_id FROM campaign_sends cs JOIN subscribers s ON s.id = cs.subscriber_id
                WHERE cs.campaign_id = ? AND cs.status = 'pending' LIMIT ?`,
    // Someone moved to another list after the send started is skipped, so the email stays on its own list.
    may: (r) => may.includes(r.status) && r.list_id === list,
    render: (r) => ({ token: r.unsub_token, status: r.status, name: r.name }),
  };
}

/** Send the next batches of every campaign that is sending. Safe to run again at any time. */
export async function runCampaigns(env, { batches = BATCHES } = {}) {
  const { results: sending } = await env.DB.prepare("SELECT * FROM campaigns WHERE status = 'sending' ORDER BY send_started_at").all();
  const address = await mailingAddress(env);
  const portalOrigin = env.PORTAL_ORIGIN || '';
  const logoUrl = emailLogoUrl(env);
  const allow = (env.EMAIL_ALLOWLIST || '').split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
  const out = [];
  let left = batches;
  for (const c of sending) {
    let sent = 0, failed = 0, skipped = 0;
    const src = sendSource(c);
    while (left > 0) {
      const { results: rows } = await env.DB.prepare(src.pending).bind(c.id, PER_REQUEST).all();
      if (!rows.length) break;
      left -= 1;
      const t = now();
      // Someone who unsubscribed, moved to another list or turned breeder announcements off after the send started,
      // or who is outside a test allowlist, is skipped.
      const go = rows.filter((r) => src.may(r) && (!allow.length || allow.includes(r.email.toLowerCase())));
      const skip = rows.filter((r) => !go.includes(r));
      const results = go.length ? await deliver(env, go.map((r) => ({ to: r.email, ...renderCampaign(c, { ...src.render(r), portalOrigin, address, logoUrl }) })), src.template) : [];
      const stmts = [
        ...go.map((r, i) => env.DB.prepare(`UPDATE ${src.table} SET status = ?, provider_id = ?, error = ?, sent_at = ? WHERE campaign_id = ? AND ${src.key} = ?`)
          .bind(results[i].ok ? 'sent' : 'failed', results[i].id || null, results[i].error || null, t, c.id, r.k)),
        ...skip.map((r) => env.DB.prepare(`UPDATE ${src.table} SET status = 'skipped', sent_at = ? WHERE campaign_id = ? AND ${src.key} = ?`).bind(t, c.id, r.k)),
      ];
      await batchAll(env, stmts);
      sent += results.filter((x) => x.ok).length; failed += results.filter((x) => !x.ok).length; skipped += skip.length;
    }
    const { n } = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${src.table} WHERE campaign_id = ? AND status = 'pending'`).bind(c.id).first();
    const counts = await env.DB.prepare(
      `SELECT SUM(status = 'sent') AS sent, SUM(status = 'failed') AS failed FROM ${src.table} WHERE campaign_id = ?`,
    ).bind(c.id).first();
    await env.DB.prepare(`UPDATE campaigns SET sent_count = ?, failed_count = ?, updated_at = ?${n ? '' : ", status = 'sent', sent_at = ?"} WHERE id = ?`)
      .bind(...[counts.sent || 0, counts.failed || 0, now(), ...(n ? [] : [now()]), c.id]).run();
    out.push({ id: c.id, sent, failed, skipped, pending: n });
    if (left <= 0) break;
  }
  return out;
}

/**
 * A test copy to one address, the operator's own, marked as a test in the subject, greeting them by their own name.
 * A breeder email's test copy carries the breeder footer, with the kennel name for a one-kennel email.
 */
export async function sendCampaignTest(env, c, to, name = '', { kennel = '' } = {}) {
  const address = await mailingAddress(env);
  const kind = isBreederAudience(c.audience) ? 'breeder' : 'list';
  const msg = renderCampaign(c, { token: 'test-copy', portalOrigin: env.PORTAL_ORIGIN || '', address: address || ADDRESS_NOT_SET, logoUrl: emailLogoUrl(env), name, kind, kennel });
  const [r] = await deliver(env, [{ to, ...msg, subject: `[Test] ${msg.subject}` }], kind === 'breeder' ? 'breeder_campaign' : 'campaign');
  if (!r.ok) throw new Error('The email service refused the test copy.');
  return r;
}
