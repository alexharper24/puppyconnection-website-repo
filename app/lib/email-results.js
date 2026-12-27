// What happened to each list and breeder email after it was sent (Alex, 2026-12-10, migrations/0111).
//
// Resend posts a notice to the portal's /resend/webhook for each delivery, bounce, spam report, open and click,
// naming the message by the id it gave when the email went out. The id leads to the send row, the send row to the
// email, and each message counts once per kind in campaign_results. An unsubscribe or stop link carries the email's
// id, so an unsubscribe counts against the email it came in.
//
// A permanent bounce or a spam report also takes the address off: a list address is unsubscribed, and a breeder
// address has announcement emails turned off. Mail to addresses that bounce or complain hurts the delivery of
// everything else Puppy Connection sends.
//
// The notices are signed the Svix way, which Resend uses (docs.svix.com/receiving/verifying-payloads/how-manual,
// read 2026-12-10): HMAC-SHA256 over "<svix-id>.<svix-timestamp>.<raw body>", keyed with the base64 part of the
// whsec_ secret, sent as space-separated "v1,<base64>" entries. Neither page gives a tolerance, so five minutes.

import { now, timingSafeEqual, sha256hex } from './util.js';
import { auditStmt } from './store.js';
import { clearAlertStmts } from './subscribers.js';
import { alertAddress, stopEverythingStmts } from './breed-alerts.js';

export const RESULT_KINDS = ['delivered', 'bounced', 'complained', 'opened', 'clicked', 'unsubscribed'];
const EVENT_KIND = {
  'email.delivered': 'delivered',
  'email.bounced': 'bounced',
  'email.complained': 'complained',
  'email.opened': 'opened',
  'email.clicked': 'clicked',
};
const TOLERANCE_SECONDS = 5 * 60;

function b64ToBytes(s) {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToB64(bytes) {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

/**
 * Whether a notice really came from Resend. headers is a Headers object or a plain object, raw is the body exactly
 * as it arrived. nowSeconds is passed by the tests, which check the Svix page's own example.
 */
export async function verifyResendSignature(secret, headers, raw, { nowSeconds = Math.floor(Date.now() / 1000), tolerance = TOLERANCE_SECONDS } = {}) {
  const get = (k) => (typeof headers.get === 'function' ? headers.get(k) : headers[k]) || '';
  const id = get('svix-id'), ts = get('svix-timestamp'), sig = get('svix-signature');
  if (!secret || !id || !ts || !sig) return false;
  const t = Number(ts);
  if (!Number.isFinite(t) || Math.abs(nowSeconds - t) > tolerance) return false;
  let key;
  try { key = b64ToBytes(String(secret).replace(/^whsec_/, '')); } catch { return false; }
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = bytesToB64(new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(`${id}.${ts}.${raw}`))));
  return sig.split(' ').some((entry) => {
    const [version, value] = entry.split(',');
    return version === 'v1' && timingSafeEqual(value || '', mac);
  });
}

/** The send row a Resend message id belongs to, on the list or the breeder side, or null for any other email. */
async function sendFor(env, providerId) {
  const list = await env.DB.prepare('SELECT campaign_id, subscriber_id FROM campaign_sends WHERE provider_id = ?').bind(providerId).first();
  if (list) return { campaignId: list.campaign_id, subscriberId: list.subscriber_id };
  const b = await env.DB.prepare('SELECT campaign_id, email FROM breeder_campaign_sends WHERE provider_id = ?').bind(providerId).first();
  return b ? { campaignId: b.campaign_id, email: b.email } : null;
}

/** Count one kind once per message. Answers whether it was new. */
async function count(env, campaignId, providerId, kind, at = now()) {
  if (!RESULT_KINDS.includes(kind)) return false;
  const r = await env.DB.prepare('INSERT OR IGNORE INTO campaign_events (campaign_id, provider_id, kind, at) VALUES (?, ?, ?, ?)')
    .bind(campaignId, providerId, kind, at).run();
  if (r.meta.changes !== 1) return false;
  await env.DB.batch([
    env.DB.prepare('INSERT OR IGNORE INTO campaign_results (campaign_id) VALUES (?)').bind(campaignId),
    // kind is one of RESULT_KINDS, each a column of campaign_results.
    env.DB.prepare(`UPDATE campaign_results SET ${kind} = ${kind} + 1 WHERE campaign_id = ?`).bind(campaignId),
  ]);
  return true;
}

/** Take an address off after a permanent bounce or a spam report, as the email's own unsubscribe link would. */
async function takeOff(env, send, why) {
  const t = now();
  if (send.subscriberId) {
    const who = await env.DB.prepare('SELECT email FROM subscribers WHERE id = ?').bind(send.subscriberId).first();
    return [
      ...(who ? clearAlertStmts(env, who.email) : []),
      env.DB.prepare("UPDATE subscribers SET status = 'unsubscribed', unsubscribed_at = ?, name = NULL, source = NULL, import_batch = NULL, created_at = ? WHERE id = ? AND status != 'unsubscribed'")
        .bind(t, t, send.subscriberId),
      auditStmt(env, 'system', 'resend', `subscriber.${why}`, 'subscriber', send.subscriberId, null, null),
    ];
  }
  return [
    env.DB.prepare('UPDATE breeder_mail_prefs SET announcements_off_at = ? WHERE email = ? AND announcements_off_at IS NULL').bind(t, send.email),
    auditStmt(env, 'system', 'resend', `breeder_mail.${why}`, 'breeder_mail', send.email, null, null),
  ];
}

/** Act on one notice from Resend. Answers what was done, for the tests and the log. */
export async function recordResendEvent(env, event) {
  const kind = EVENT_KIND[event && event.type];
  const providerId = event && event.data && event.data.email_id;
  if (!kind || !providerId) return { ignored: 'kind' };
  // Resend's email.bounced is a permanent rejection (resend.com/docs/dashboard/webhooks/event-types). A bounce
  // marked Temporary or Transient is counted and the address stays.
  const bounceType = String((event.data.bounce && event.data.bounce.type) || '').toLowerCase();
  const off = kind === 'complained' ? 'complained' : kind === 'bounced' && !/^(temporary|transient)/.test(bounceType) ? 'bounced' : null;
  const send = await sendFor(env, String(providerId));
  if (!send) {
    // A breed alert (lib/breed-alerts.js). A permanent bounce or a spam report stops everything to the address.
    const email = off && await alertAddress(env, String(providerId));
    if (!email) return { ignored: 'not a list or breeder email' };
    await env.DB.batch([...stopEverythingStmts(env, email), auditStmt(env, 'system', 'resend', `breed_alert.${off}`, 'breed_alert', String(providerId), null, null)]);
    return { alert: true, kind, off };
  }
  const fresh = await count(env, send.campaignId, String(providerId), kind);
  if (off) await env.DB.batch(await takeOff(env, send, off));
  return { campaign: send.campaignId, kind, fresh, off: off || null };
}

/** An unsubscribe from the link in a list email. campaignId comes from the link, so it counts only with a matching send row. */
export async function recordUnsubscribe(env, campaignId, subscriberId) {
  if (!campaignId || !subscriberId) return false;
  const s = await env.DB.prepare('SELECT provider_id FROM campaign_sends WHERE campaign_id = ? AND subscriber_id = ?').bind(campaignId, subscriberId).first();
  return s ? count(env, campaignId, s.provider_id || `sub:${subscriberId}`, 'unsubscribed') : false;
}

/** The same for the stop link in a breeder email. */
export async function recordBreederStop(env, campaignId, email) {
  if (!campaignId || !email) return false;
  const s = await env.DB.prepare('SELECT provider_id FROM breeder_campaign_sends WHERE campaign_id = ? AND email = ?').bind(campaignId, email).first();
  // With no Resend id, as in the local simulation, the key is a hash of the address, so campaign_events holds no address.
  return s ? count(env, campaignId, s.provider_id || `addr:${await sha256hex(String(email).toLowerCase())}`, 'unsubscribed') : false;
}
