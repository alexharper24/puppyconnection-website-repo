// What happened to each list and breeder email after it was sent (migrations/0111, Alex 2026-12-10).
//
//   node app/dev/email-results-test.mjs                 part 1 only, on Node with no server
//   PORTAL=http://localhost:8817 ADMIN=http://localhost:8818 RESEND_WEBHOOK_SECRET=whsec_... node app/dev/email-results-test.mjs --http
//
// Part 1 runs the real lib/email-results.js and lib/campaigns.js against a fresh copy of schema.sql. It checks the
// Svix signature against the example on docs.svix.com, that each kind counts once per message however often Resend
// sends it, that a permanent bounce or a spam report takes the address off and a temporary bounce does not, that a
// notice for any other email is ignored, and that an unsubscribe from an email's link counts against that email.
//
// Part 2 (--http) needs the local portal and admin Workers, the portal started with the same RESEND_WEBHOOK_SECRET.
// It posts signed and unsigned notices to /resend/webhook and reads the counts back from the admin.

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { d1, freshSchema, APP } from './node-env.mjs';
import { startCampaign, startBreederCampaign, runCampaigns, renderCampaign } from '../lib/campaigns.js';
import { verifyResendSignature, recordResendEvent, recordUnsubscribe, recordBreederStop } from '../lib/email-results.js';

let fails = 0, passes = 0;
function check(label, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? `\n      ${detail}` : ''}`);
  if (ok) passes += 1; else fails += 1;
}

const T = '2026-12-10T12:00:00Z';
const ev = (type, id, extra = {}) => ({ type, created_at: T, data: { email_id: id, ...extra } });

async function part1() {
  // The example on docs.svix.com/receiving/verifying-payloads/how-manual, read 2026-12-10.
  const h = { 'svix-id': 'msg_loFOjxBNrRLzqYUf', 'svix-timestamp': '1731705121', 'svix-signature': 'v1,rAvfW3dJ/X/qxhsaXPOyyCGmRKsaKWcsNccKXlIktD0=' };
  const body = '{"event_type":"ping","data":{"success":true}}';
  const secret = 'whsec_plJ3nmyCDGBKInavdOK15jsl';
  check('the Svix example signature checks out', await verifyResendSignature(secret, h, body, { nowSeconds: 1731705121 }));
  check('a changed body is refused', !(await verifyResendSignature(secret, h, body + ' ', { nowSeconds: 1731705121 })));
  check('an old timestamp is refused', !(await verifyResendSignature(secret, h, body, { nowSeconds: 1731705121 + 600 })));
  check('a missing secret is refused', !(await verifyResendSignature('', h, body, { nowSeconds: 1731705121 })));

  const db = d1();
  await freshSchema(db);
  const env = { DB: db, EMAIL_MODE: 'log', PORTAL_ORIGIN: 'https://portal.test' };
  const run = (sql, ...a) => db.prepare(sql).bind(...a).run();
  const one = (sql, ...a) => db.prepare(sql).bind(...a).first();
  await run("INSERT INTO settings (key, value) VALUES ('mailing_address', 'PO Box 1, Testville, IN 46000')");
  for (const [id, email] of [['s1', 'one@list.test'], ['s2', 'two@list.test'], ['s3', 'three@list.test'], ['s4', 'four@list.test']]) {
    await run("INSERT INTO subscribers (id, email, name, source, status, unsub_token, created_at) VALUES (?, ?, NULL, 'site', 'subscribed', ?, ?)", id, email, `tok-${id}`, T);
  }
  await run("INSERT INTO campaigns (id, subject, body, created_by, created_at, updated_at) VALUES ('c1', 'News', 'Hello', 'test', ?, ?)", T, T);
  await run("INSERT INTO campaigns (id, subject, body, created_by, created_at, updated_at, status, sent_count) VALUES ('old', 'Old news', 'Hi', 'test', ?, ?, 'sent', 3)", T, T);
  await startCampaign(env, 'c1');
  check('an email that starts sending has its results at zero', !!(await one("SELECT 1 AS y FROM campaign_results WHERE campaign_id = 'c1' AND delivered = 0")));
  check('an email sent before results were kept has none', !(await one("SELECT 1 AS y FROM campaign_results WHERE campaign_id = 'old'")));
  await runCampaigns(env);
  // The log mode keeps no Resend id, so the test gives each send row the id Resend would have.
  for (const s of ['s1', 's2', 's3', 's4']) await run("UPDATE campaign_sends SET provider_id = ? WHERE campaign_id = 'c1' AND subscriber_id = ?", `re-${s}`, s);

  const msg = renderCampaign({ id: 'c1', subject: 'News', body: 'Hello' }, { token: 'tok-s1', portalOrigin: 'https://portal.test', address: 'x' });
  check('the unsubscribe link names the email', msg.text.includes('/unsubscribe?t=tok-s1&c=c1') && msg.headers['List-Unsubscribe'].includes('&c=c1'), msg.headers['List-Unsubscribe']);
  const test = renderCampaign({ id: 'c1', subject: 'News', body: 'Hello' }, { token: 'test-copy', portalOrigin: 'https://portal.test', address: 'x' });
  check('a test copy\'s link names no email', !test.text.includes('&c='));

  await recordResendEvent(env, ev('email.delivered', 're-s1'));
  await recordResendEvent(env, ev('email.delivered', 're-s2'));
  await recordResendEvent(env, ev('email.delivered', 're-s1'));
  await recordResendEvent(env, ev('email.opened', 're-s1'));
  await recordResendEvent(env, ev('email.opened', 're-s1'));
  await recordResendEvent(env, ev('email.clicked', 're-s1', { click: { link: 'https://puppy-connection.com/' } }));
  const tmp = await recordResendEvent(env, ev('email.bounced', 're-s3', { bounce: { type: 'Temporary', subType: 'MailboxFull' } }));
  const perm = await recordResendEvent(env, ev('email.bounced', 're-s4', { bounce: { type: 'Permanent', subType: 'General' } }));
  const spam = await recordResendEvent(env, ev('email.complained', 're-s2'));
  const other = await recordResendEvent(env, ev('email.delivered', 're-transactional'));
  const skip = await recordResendEvent(env, ev('email.sent', 're-s1'));
  let r = await one("SELECT * FROM campaign_results WHERE campaign_id = 'c1'");
  check('a delivery counts once per message', r.delivered === 2, JSON.stringify(r));
  check('two opens by one person count once', r.opened === 1);
  check('a click counts', r.clicked === 1);
  check('both bounces count', r.bounced === 2);
  check('a spam report counts', r.complained === 1);
  check('a temporary bounce leaves the address on the list', !tmp.off && (await one("SELECT status FROM subscribers WHERE id = 's3'")).status === 'subscribed');
  check('a permanent bounce takes the address off the list', perm.off === 'bounced' && (await one("SELECT status FROM subscribers WHERE id = 's4'")).status === 'unsubscribed');
  check('a spam report takes the address off the list', spam.off === 'complained' && (await one("SELECT status FROM subscribers WHERE id = 's2'")).status === 'unsubscribed');
  check('each removal has its audit row', !!(await one("SELECT 1 AS y FROM audit_log WHERE action = 'subscriber.bounced' AND entity_id = 's4'"))
    && !!(await one("SELECT 1 AS y FROM audit_log WHERE action = 'subscriber.complained' AND entity_id = 's2'")));
  check('a notice for any other email is ignored', !!other.ignored && !!skip.ignored);
  check('the removals are not counted as unsubscribes', r.unsubscribed === 0);

  check('an unsubscribe from the email\'s link counts against it', await recordUnsubscribe(env, 'c1', 's1'));
  check('the same unsubscribe twice counts once', !(await recordUnsubscribe(env, 'c1', 's1')));
  check('a link naming an email the person was not sent counts nothing', !(await recordUnsubscribe(env, 'old', 's1')));
  r = await one("SELECT unsubscribed FROM campaign_results WHERE campaign_id = 'c1'");
  check('the email shows one unsubscribe', r.unsubscribed === 1, JSON.stringify(r));
  check('no address is kept in the event rows', !(await one("SELECT 1 AS y FROM campaign_events WHERE provider_id LIKE '%@%'")));

  // A breeder email: a spam report turns announcements off, and the stop link counts as an unsubscribe.
  await run("INSERT INTO breeders (id, email, status, created_at, updated_at) VALUES ('bA', 'dana@alpha.test', 'approved', ?, ?)", T, T);
  await run("INSERT INTO breeder_profiles (breeder_id, business_name, updated_at) VALUES ('bA', 'Alpha Kennel', ?)", T);
  await run("INSERT INTO breeder_members (id, breeder_id, email, name, added_by, added_at, awaiting_accept) VALUES ('m1', 'bA', 'lee@alpha.test', 'Lee', 'test', ?, 0)", T);
  await run("INSERT INTO campaigns (id, subject, body, created_by, created_at, updated_at, audience) VALUES ('cb', 'Season', 'Hi', 'test', ?, ?, 'breeders')", T, T);
  await startBreederCampaign(env, 'cb');
  await runCampaigns(env);
  await run("UPDATE breeder_campaign_sends SET provider_id = 're-dana' WHERE campaign_id = 'cb' AND email = 'dana@alpha.test'");
  const bs = await recordResendEvent(env, ev('email.complained', 're-dana'));
  check('a breeder spam report turns announcement emails off', bs.off === 'complained' && !!(await one("SELECT announcements_off_at FROM breeder_mail_prefs WHERE email = 'dana@alpha.test'")).announcements_off_at);
  check('a breeder stop link counts against the email', await recordBreederStop(env, 'cb', 'lee@alpha.test'));
  r = await one("SELECT complained, unsubscribed FROM campaign_results WHERE campaign_id = 'cb'");
  check('the breeder email shows the spam report and the stop', r.complained === 1 && r.unsubscribed === 1, JSON.stringify(r));
  check('the breeder stop keeps no address in the event rows', !(await one("SELECT 1 AS y FROM campaign_events WHERE provider_id LIKE '%@%'")));
}

async function sign(secret, id, ts, raw) {
  const key = Uint8Array.from(atob(secret.replace(/^whsec_/, '')), (c) => c.charCodeAt(0));
  const k = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', k, new TextEncoder().encode(`${id}.${ts}.${raw}`)));
  return `v1,${btoa(String.fromCharCode(...mac))}`;
}

async function part2() {
  const { Client } = await import('./e2e.mjs');
  const PORTAL = process.env.PORTAL || 'http://localhost:8787';
  const ADMIN = process.env.ADMIN || 'http://localhost:8788';
  const SECRET = process.env.RESEND_WEBHOOK_SECRET || '';
  const WRANGLER = process.env.WRANGLER_JS || path.resolve(APP, '../../teapup-website-repo/admin/node_modules/wrangler/bin/wrangler.js');
  const sql = (command) => {
    const out = execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', 'puppyconnection', '--local', '--persist-to', path.join(APP, '.state'),
      '--config', path.join(APP, 'portal/wrangler.jsonc'), '--json', '--command', command], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
    return JSON.parse(out.slice(out.indexOf('[')))[0].results;
  };
  const post = async (raw, headers) => fetch(`${PORTAL}/resend/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: raw });
  const stamp = Date.now();
  const cid = `c-results-${stamp}`, sid = `s-results-${stamp}`, pid = `re-${stamp}`;

  if (!SECRET) {
    const r = await post('{}', {});
    check('with no secret set, the webhook answers that results are not set up', r.status === 503, String(r.status));
    return;
  }
  sql(`INSERT INTO subscribers (id, email, source, status, unsub_token, created_at) VALUES ('${sid}', 'results-${stamp}@list.test', 'site', 'subscribed', 'tok-${stamp}', '${T}')`);
  sql(`INSERT INTO campaigns (id, subject, body, created_by, created_at, updated_at, status, total, sent_count, sent_at) VALUES ('${cid}', 'Results test ${stamp}', 'Hi', 'test', '${T}', '${T}', 'sent', 1, 1, '${T}')`);
  sql(`INSERT INTO campaign_sends (campaign_id, subscriber_id, status, provider_id, sent_at) VALUES ('${cid}', '${sid}', 'sent', '${pid}', '${T}')`);
  sql(`INSERT INTO campaign_results (campaign_id) VALUES ('${cid}')`);

  const ts = String(Math.floor(Date.now() / 1000));
  const raw = JSON.stringify(ev('email.opened', pid));
  check('an unsigned notice is refused', (await post(raw, {})).status === 400);
  check('a notice signed with another secret is refused', (await post(raw, { 'svix-id': 'msg_1', 'svix-timestamp': ts, 'svix-signature': await sign('whsec_' + btoa('another secret'), 'msg_1', ts, raw) })).status === 400);
  const ok = await post(raw, { 'svix-id': 'msg_2', 'svix-timestamp': ts, 'svix-signature': await sign(SECRET, 'msg_2', ts, raw) });
  const okBody = await ok.json().catch(() => ({}));
  check('a signed notice is taken', ok.status === 200 && okBody.kind === 'opened' && okBody.fresh === true, `${ok.status} ${JSON.stringify(okBody)}`);

  const page = await (await fetch(`${PORTAL}/unsubscribe?t=tok-${stamp}&c=${cid}`)).text();
  check('the unsubscribe page carries the email through its button', page.includes(`name="c" value="${cid}"`));
  const un = await fetch(`${PORTAL}/unsubscribe`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `t=tok-${stamp}&c=${cid}` });
  check('the unsubscribe button works', un.status === 200);

  const admin = new Client(ADMIN);
  const list = await admin.get('/api/campaigns');
  const c = (list.data.campaigns || []).find((x) => x.id === cid);
  check('the admin lists the email with its opens and unsubscribes', !!c && c.has_results === 1 && c.opened === 1 && c.unsubscribed === 1, JSON.stringify(c));
}

await part1();
if (process.argv.includes('--http')) await part2();
console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
