// Breeder emails (migrations/0108, Alex 2026-12-05).
//
//   node app/dev/breeder-email-test.mjs                 part 1 only, on Node with no server
//   PORTAL=http://localhost:8817 ADMIN=http://localhost:8818 node app/dev/breeder-email-test.mjs --http
//
// Part 1 runs the real lib/campaigns.js against a fresh copy of schema.sql. It proves who a breeder email reaches:
// every person who signs in for an approved kennel, once per address, and never a kennel still signing up, waiting
// for approval, suspended or closed, a person who has not accepted an invitation, or an address that turned
// announcement emails off, including one that turns them off after the send has started. It checks the greeting
// falls back to the kennel name, the footer carries the stop link and the mailing address, and a one-kennel email
// reaches only that kennel's people.
//
// Part 2 (--http) needs the local portal and admin Workers. It proves staff reach breeder emails and not the
// mailing list, that list routes refuse a breeder email and breeder routes refuse a list email, that a one-kennel
// send is in the kennel's Activity, and that the stop link turns announcements off and back on.

import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { d1, freshSchema, APP } from './node-env.mjs';
import {
  breederRecipients, startBreederCampaign, runCampaigns, renderCampaign, BREEDER_STILL, breederStopUrl,
} from '../lib/campaigns.js';

let fails = 0, passes = 0;
function check(label, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? `\n      ${detail}` : ''}`);
  if (ok) passes += 1; else fails += 1;
}

const T = '2026-12-05T12:00:00Z';
const ADDRESS = 'PO Box 1, Testville, IN 46000';

async function part1() {
  const db = d1();
  await freshSchema(db);
  const env = { DB: db, EMAIL_MODE: 'log', PORTAL_ORIGIN: 'https://portal.test' };
  const run = (sql, ...a) => db.prepare(sql).bind(...a).run();
  await run("INSERT INTO settings (key, value) VALUES ('mailing_address', ?)", ADDRESS);
  const kennel = async (id, email, status, business, contact = null, extra = {}) => {
    await run('INSERT INTO breeders (id, email, status, profile_submitted_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      id, email, status, extra.submitted ? T : null, extra.at || T, T);
    await run('INSERT INTO breeder_profiles (breeder_id, business_name, contact_name, updated_at) VALUES (?, ?, ?, ?)', id, business, contact, T);
  };
  const member = (id, breederId, email, name = null, awaiting = 0) =>
    run('INSERT INTO breeder_members (id, breeder_id, email, name, added_by, added_at, awaiting_accept) VALUES (?, ?, ?, ?, ?, ?, ?)', id, breederId, email, name, 'test', T, awaiting);

  // Two approved kennels that share an address, with a person who turned announcements off and one still invited.
  await kennel('bA', 'dana@alpha.test', 'approved', 'Alpha Kennel', 'dana smith', { at: '2026-11-01T00:00:00Z' });
  await member('mA1', 'bA', 'Shared@Both.test');
  await member('mA2', 'bA', 'lee@alpha.test', 'Lee Park');
  await kennel('bB', 'shared@both.test', 'approved', 'Beta Kennel', null, { at: '2026-11-02T00:00:00Z' });
  await member('mB1', 'bB', 'out@beta.test', 'Opted Out');
  await member('mB2', 'bB', 'invited@beta.test', 'Not Yet', 1);
  await run('INSERT INTO breeder_mail_prefs (email, token, created_at, announcements_off_at) VALUES (?, ?, ?, ?)', 'out@beta.test', 'tok-out', T, T);
  // Kennels a breeders email must leave out.
  await kennel('bC', 'signing@up.test', 'pending', 'Still Signing Up');
  await kennel('bD', 'waiting@approval.test', 'pending', 'Waiting Kennel', null, { submitted: true });
  await kennel('bE', 'closed@kennel.test', 'approved', 'Closed Kennel');
  await run("INSERT INTO account_requests (id, breeder_id, kind, created_at, resolved_at, resolved_by) VALUES ('ar1', 'bE', 'close', ?, ?, 'test')", T, T);
  await kennel('bF', 'suspended@kennel.test', 'suspended', 'Suspended Kennel');
  await kennel('bG', 'declined@kennel.test', 'declined', 'Declined Kennel');

  const all = await breederRecipients(env);
  const emails = all.people.map((p) => p.email).sort();
  check('a breeders email reaches each person who signs in for an approved kennel', JSON.stringify(emails) === JSON.stringify(['dana@alpha.test', 'lee@alpha.test', 'shared@both.test']), emails.join(', '));
  check('an address on two kennels is counted once', emails.filter((e) => e === 'shared@both.test').length === 1);
  check('the opted-out person is counted apart', all.opted_out === 1, String(all.opted_out));
  for (const e of ['signing@up.test', 'waiting@approval.test', 'closed@kennel.test', 'suspended@kennel.test', 'declined@kennel.test', 'invited@beta.test', 'out@beta.test']) {
    check(`${e} is not in a breeders email`, !emails.includes(e));
  }

  // A breeders email, sent by the real job in log mode.
  const cid = 'c-breeders-1';
  await run("INSERT INTO campaigns (id, subject, body, created_by, created_at, updated_at, audience) VALUES (?, ?, ?, 'test', ?, ?, 'breeders')",
    cid, 'News for {first name}', 'Hi {first name},\n\nThe new season starts soon.', T, T);
  const total = await startBreederCampaign(env, cid);
  check('the send queues one row per address', total === 3, String(total));
  await runCampaigns(env);
  const mail = (await db.prepare('SELECT to_addr, subject, body FROM dev_mailbox ORDER BY id').all()).results;
  const to = mail.map((m) => m.to_addr.toLowerCase()).sort();
  check('the email went to exactly the three people', JSON.stringify(to) === JSON.stringify(['dana@alpha.test', 'lee@alpha.test', 'shared@both.test']), to.join(', '));
  check('an unapproved breeder was not sent to', !to.some((e) => /signing@up|waiting@approval|closed@|suspended@|declined@/.test(e)));
  check('the opted-out person was not sent to', !to.includes('out@beta.test'));
  check('the duplicate address got one copy', to.filter((e) => e === 'shared@both.test').length === 1);
  const byTo = Object.fromEntries(mail.map((m) => [m.to_addr.toLowerCase(), m]));
  check('a stored name greets by first name', /^Hi Dana,/.test(byTo['dana@alpha.test'].body) && byTo['dana@alpha.test'].subject === 'News for Dana', byTo['dana@alpha.test'].subject);
  check('no stored name greets by the kennel name', /^Hi Beta Kennel,/.test(byTo['shared@both.test'].body), byTo['shared@both.test'].body.slice(0, 40));
  const dana = byTo['dana@alpha.test'].body;
  const tok = (await db.prepare("SELECT token FROM breeder_mail_prefs WHERE email = 'dana@alpha.test'").first()).token;
  check('each address now has its own stop link', !!tok && dana.includes(breederStopUrl('https://portal.test', tok)), dana.slice(-300));
  check('the footer says account, payment and listing emails still come', dana.includes(BREEDER_STILL));
  check('the footer carries the mailing address', dana.includes(ADDRESS));
  check('the footer names the kennel', dana.includes('sign in to Puppy Connection for Alpha Kennel'));
  const c = await db.prepare('SELECT status, total, sent_count, audience FROM campaigns WHERE id = ?').bind(cid).first();
  check('the campaign is recorded as sent to breeders', c.status === 'sent' && c.sent_count === 3 && c.audience === 'breeders', JSON.stringify(c));
  check('the email log names breeder emails apart from list emails', (await db.prepare("SELECT COUNT(*) AS n FROM email_log WHERE template = 'breeder_campaign'").first()).n === 3);

  const r = renderCampaign({ subject: 's', body: 'b' }, { token: 'tk', portalOrigin: 'https://portal.test', address: ADDRESS, kind: 'breeder', kennel: 'Alpha Kennel', name: '' });
  check('the one-click stop header points at the breeder stop link', r.headers['List-Unsubscribe'] === '<https://portal.test/breeder-emails/stop?t=tk>' && r.headers['List-Unsubscribe-Post'] === 'List-Unsubscribe=One-Click');
  check('the html footer offers to turn announcements off, not to unsubscribe', r.html.includes('turn them off here') && r.html.includes(BREEDER_STILL) && !r.html.includes('unsubscribe here'));
  const list = renderCampaign({ subject: 's', body: 'Hi {first name},' }, { token: 'tk', portalOrigin: 'https://portal.test', address: ADDRESS, name: '' });
  check('a list email is unchanged: unsubscribe link and "there"', list.html.includes('unsubscribe here') && /\/unsubscribe\?t=tk/.test(list.headers['List-Unsubscribe']) && list.text.startsWith('Hi there,'));

  // Someone who turns announcements off after a send starts is skipped.
  const c2 = 'c-breeders-2';
  await run("INSERT INTO campaigns (id, subject, body, created_by, created_at, updated_at, audience) VALUES (?, 'Second', 'Hello again.', 'test', ?, ?, 'breeders')", c2, T, T);
  await startBreederCampaign(env, c2);
  await run("UPDATE breeder_mail_prefs SET announcements_off_at = ? WHERE email = 'lee@alpha.test'", T);
  await db.exec('DELETE FROM dev_mailbox');
  await runCampaigns(env);
  const to2 = (await db.prepare('SELECT to_addr FROM dev_mailbox').all()).results.map((m) => m.to_addr.toLowerCase()).sort();
  check('turning off after the send started skips that person', JSON.stringify(to2) === JSON.stringify(['dana@alpha.test', 'shared@both.test']), to2.join(', '));
  check('the skipped row is marked skipped', (await db.prepare("SELECT status FROM breeder_campaign_sends WHERE campaign_id = ? AND email = 'lee@alpha.test'").bind(c2).first()).status === 'skipped');
  check('a later breeders email leaves the person out from the start', !(await breederRecipients(env)).people.some((p) => p.email === 'lee@alpha.test'));
  let again = '';
  try { await startBreederCampaign(env, c2); } catch (e) { again = e.message; }
  check('a sent breeder email cannot be sent again', /already been sent/.test(again), again);

  // One kennel.
  const c3 = 'c-kennel-B';
  await run("INSERT INTO campaigns (id, subject, body, created_by, created_at, updated_at, audience) VALUES (?, 'For Beta', 'Hi {first name}.', 'test', ?, ?, 'breeder')", c3, T, T);
  await run("INSERT INTO campaign_kennel (campaign_id, breeder_id, kennel) VALUES (?, 'bB', 'Beta Kennel')", c3);
  await db.exec('DELETE FROM dev_mailbox');
  await startBreederCampaign(env, c3);
  await runCampaigns(env);
  const to3 = (await db.prepare('SELECT to_addr FROM dev_mailbox').all()).results.map((m) => m.to_addr.toLowerCase());
  check('a one-kennel email reaches only that kennel, leaving out the opted-out and the invited', JSON.stringify(to3) === JSON.stringify(['shared@both.test']), to3.join(', '));
  check('a one-kennel email reaches a kennel that is not approved when asked', (await breederRecipients(env, 'bD')).people.map((p) => p.email).join() === 'waiting@approval.test');

  // A list campaign cannot be started as a breeder email.
  await run("INSERT INTO campaigns (id, subject, body, created_by, created_at, updated_at) VALUES ('c-list', 'List', 'x', 'test', ?, ?)", T, T);
  let refused = '';
  try { await startBreederCampaign(env, 'c-list'); } catch (e) { refused = e.message; }
  check('a mailing list email cannot go to breeders', /not a breeder email/.test(refused), refused);
}

// ---------------------------------------------------------------- part 2, over HTTP
async function part2() {
  const { Client } = await import('./e2e.mjs');
  const PORTAL = process.env.PORTAL || 'http://localhost:8787';
  const ADMIN = process.env.ADMIN || 'http://localhost:8788';
  const WRANGLER = process.env.WRANGLER_JS || path.resolve(APP, '../../teapup-website-repo/admin/node_modules/wrangler/bin/wrangler.js');
  const sql = (command) => {
    const out = execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', 'puppyconnection', '--local', '--persist-to', path.join(APP, '.state'),
      '--config', path.join(APP, 'portal/wrangler.jsonc'), '--json', '--command', command], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
    return JSON.parse(out.slice(out.indexOf('[')))[0].results;
  };
  const admin = new Client(ADMIN);
  const stamp = Date.now();
  const me = (await admin.get('/api/whoami')).data;
  const role = me.role;
  // A send needs the mailing address, which a fresh local seed does not have. One already set is kept.
  sql(`INSERT INTO settings (key, value) VALUES ('mailing_address', '${ADDRESS}') ON CONFLICT (key) DO NOTHING`);
  sql(`UPDATE people SET role = 'staff' WHERE email = '${me.email}'`);
  try {
    check('staff are refused the mailing list emails', (await admin.get('/api/campaigns')).status === 403);
    const list = await admin.get('/api/breeder-emails');
    check('staff open Breeder emails', list.status === 200 && typeof list.data.reach.count === 'number', `${list.status} ${JSON.stringify(list.data).slice(0, 200)}`);
    check('staff can draw the preview', (await admin.post('/api/campaign-preview', { subject: 'x', body: 'Hi {first name}', kind: 'breeder', kennel: 'Sample Kennel', name: '' })).data.html.includes('Hi Sample Kennel'));

    // A one-kennel email to a breeder in the local seed.
    const b = sql("SELECT b.id, p.business_name FROM breeders b JOIN breeder_profiles p ON p.breeder_id = b.id WHERE b.status = 'approved' LIMIT 1")[0];
    let r = await admin.post('/api/breeder-emails', { subject: `Kennel note ${stamp}`, body: 'Hi {first name},\n\nA note just for you.', breeder_id: b.id });
    check('staff save a one-kennel draft', r.status === 201, JSON.stringify(r.data));
    const kid = r.data.id;
    check('the draft is fixed to that kennel', sql(`SELECT c.audience, k.breeder_id FROM campaigns c JOIN campaign_kennel k ON k.campaign_id = c.id WHERE c.id = '${kid}'`)[0].breeder_id === b.id);
    check('a list route cannot change a breeder email', (await admin.put(`/api/campaigns/${kid}`, { subject: 'x', body: 'y' })).status === 403);
    sql(`UPDATE people SET role = 'owner' WHERE email = '${me.email}'`);
    check('even for an owner, a list route answers 404 for a breeder email', (await admin.post(`/api/campaigns/${kid}/send`, { confirm_count: 1 })).status === 404);
    const lid = (await admin.post('/api/campaigns', { subject: `List ${stamp}`, body: 'x' })).data.id;
    check('a breeder route answers 404 for a list email', (await admin.post(`/api/breeder-emails/${lid}/send`, { confirm_count: 1 })).status === 404);
    // Alex, 2026-12-07. The Mailing list writes breeder emails too, so its drafts include them and a draft moves between audiences.
    const inList = (await admin.get('/api/campaigns')).data.campaigns.filter((x) => x.id === kid)[0];
    check('the Mailing list shows a breeder draft with its kennel', inList && inList.status === 'draft' && inList.breeder_id === b.id && inList.kennel === b.business_name, JSON.stringify(inList));
    r = await admin.put(`/api/campaigns/${lid}/audience`, { audience: 'breeders' });
    check('an owner moves a list draft to every breeder', r.status === 200 && sql(`SELECT audience FROM campaigns WHERE id = '${lid}'`)[0].audience === 'breeders', JSON.stringify(r.data));
    check('the move has its audit row', sql(`SELECT 1 FROM audit_log WHERE action = 'campaign.audience' AND entity_id = '${lid}'`).length === 1);
    check('the moved draft is now a breeder email', (await admin.put(`/api/breeder-emails/${lid}`, { subject: `List ${stamp}`, body: 'y' })).status === 200);
    r = await admin.put(`/api/campaigns/${lid}/audience`, { audience: 'subscribers' });
    check('an owner moves it back to the list', r.status === 200 && sql(`SELECT audience FROM campaigns WHERE id = '${lid}'`)[0].audience === 'subscribers'
      && sql(`SELECT COUNT(*) AS n FROM campaign_kennel WHERE campaign_id = '${lid}'`)[0].n === 0);
    check('a one-kennel move needs the kennel', (await admin.put(`/api/campaigns/${lid}/audience`, { audience: 'breeder' })).status === 400);
    const aid = (await admin.post('/api/breeder-emails', { subject: `All ${stamp}`, body: 'Hi {first name}.' })).data.id;
    sql(`UPDATE people SET role = 'staff' WHERE email = '${me.email}'`);
    r = await admin.put(`/api/campaigns/${aid}/audience`, { audience: 'breeder', breeder_id: b.id });
    check('staff move an all-breeders draft to one kennel', r.status === 200 && r.data.kennel === b.business_name
      && sql(`SELECT breeder_id FROM campaign_kennel WHERE campaign_id = '${aid}'`)[0].breeder_id === b.id, JSON.stringify(r.data));
    r = await admin.put(`/api/campaigns/${aid}/audience`, { audience: 'breeders' });
    check('staff move it back to every breeder', r.status === 200 && sql(`SELECT COUNT(*) AS n FROM campaign_kennel WHERE campaign_id = '${aid}'`)[0].n === 0);
    check('staff cannot move a breeder email to the list', (await admin.put(`/api/campaigns/${aid}/audience`, { audience: 'subscribers' })).status === 400
      && sql(`SELECT audience FROM campaigns WHERE id = '${aid}'`)[0].audience === 'breeders');
    check('staff cannot move a list email', (await admin.put(`/api/campaigns/${lid}/audience`, { audience: 'breeders' })).status === 404
      && sql(`SELECT audience FROM campaigns WHERE id = '${lid}'`)[0].audience === 'subscribers');
    check('staff get both counts for one kennel', typeof (await admin.get(`/api/breeder-emails?breeder=${b.id}`)).data.reach_all.count === 'number');
    await admin.req('DELETE', `/api/breeder-emails/${aid}`);
    sql(`UPDATE people SET role = 'owner' WHERE email = '${me.email}'`);
    await admin.req('DELETE', `/api/campaigns/${lid}`);
    sql(`UPDATE people SET role = 'staff' WHERE email = '${me.email}'`);

    r = await admin.post(`/api/breeder-emails/${kid}/test`, {});
    check('staff send themselves a test', r.status === 200 && r.data.to === me.email, JSON.stringify(r.data));
    const reach = (await admin.get(`/api/breeder-emails?breeder=${b.id}`)).data.reach.count;
    check('a send refuses a count other than the kennel\'s people', (await admin.post(`/api/breeder-emails/${kid}/send`, { confirm_count: reach + 1 })).status === 400);
    r = await admin.post(`/api/breeder-emails/${kid}/send`, { confirm_count: reach });
    check('staff send to the kennel', r.status === 200 && r.data.total === reach, JSON.stringify(r.data));
    check('the send is in the kennel\'s Activity', (await admin.get(`/api/breeders/${b.id}`)).data.audit.some((a) => a.action === 'breeder.email'));
    check('the send has its audit row', sql(`SELECT 1 FROM audit_log WHERE action = 'campaign.send' AND entity_id = '${kid}'`).length === 1);
    const hist = (await admin.get('/api/breeder-emails')).data.campaigns.filter((x) => x.id === kid)[0];
    check('the history shows the kennel name', hist && hist.kennel === b.business_name && hist.status !== 'draft', JSON.stringify(hist));
    sql(`UPDATE people SET role = 'owner' WHERE email = '${me.email}'`);
    const owners = (await admin.get('/api/campaigns')).data.campaigns.filter((x) => x.id === kid)[0];
    check('the sent breeder email is in the mailing list history with its kennel', owners && owners.audience === 'breeder' && owners.kennel === b.business_name);
    sql(`UPDATE people SET role = 'staff' WHERE email = '${me.email}'`);

    // The stop link on the portal.
    const tokRow = sql("SELECT email, token FROM breeder_mail_prefs WHERE announcements_off_at IS NULL LIMIT 1")[0];
    const page = await fetch(`${PORTAL}/breeder-emails/stop?t=${tokRow.token}`);
    check('opening the stop link changes nothing', page.status === 200 && /Stop announcement emails/.test(await page.text())
      && sql(`SELECT announcements_off_at FROM breeder_mail_prefs WHERE token = '${tokRow.token}'`)[0].announcements_off_at === null);
    const oneClick = await fetch(`${PORTAL}/breeder-emails/stop?t=${tokRow.token}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
    check('the one-click POST turns announcements off', oneClick.status === 200 && !!sql(`SELECT announcements_off_at FROM breeder_mail_prefs WHERE token = '${tokRow.token}'`)[0].announcements_off_at);
    const back = await fetch(`${PORTAL}/breeder-emails/stop`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `t=${tokRow.token}&on=1` });
    check('Turn them back on works', back.status === 200 && sql(`SELECT announcements_off_at FROM breeder_mail_prefs WHERE token = '${tokRow.token}'`)[0].announcements_off_at === null);
    check('an unknown token is refused', (await fetch(`${PORTAL}/breeder-emails/stop?t=nope`)).status === 400);
  } finally {
    sql(`UPDATE people SET role = '${role}' WHERE email = '${me.email}'`);
  }
}

await part1();
if (process.argv.includes('--http')) await part2();
console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
