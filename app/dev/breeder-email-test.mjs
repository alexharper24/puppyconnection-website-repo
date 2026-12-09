// Breeder emails (migrations/0108, Alex 2026-12-05), and named mailing lists (migrations/0109, Alex 2026-12-09) in
// parts 3 and 4 below.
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

// ---------------------------------------------------------------- named mailing lists (migrations/0109, Alex 2026-12-09)
//
// Part 3 runs the real lib/campaigns.js and lib/subscribers.js on Node. It proves a send to one list never reaches
// another, for subscribers only, all contacts and selected people, that someone moved after a send starts is skipped,
// that an unsubscribe from any list's email keeps the address out of every list's email, and that a new list name
// already in use answers the list that has it.
async function part3() {
  const { startCampaign, audienceCount } = await import('../lib/campaigns.js');
  const { resolveList, unsubscribeToken, addSubscriber, FAMILY_LIST } = await import('../lib/subscribers.js');
  const db = d1();
  await freshSchema(db);
  const env = { DB: db, EMAIL_MODE: 'log', PORTAL_ORIGIN: 'https://portal.test' };
  const run = (sql, ...a) => db.prepare(sql).bind(...a).run();
  await run("INSERT INTO settings (key, value) VALUES ('mailing_address', ?)", ADDRESS);
  check('a fresh database has the family mailing list', (await db.prepare("SELECT name FROM mailing_lists WHERE id = 'family'").first()).name === 'Family mailing list');
  const pros = await resolveList(env, { new_list: 'Breeder prospects' }, 'test');
  check('a new list is made from its name', pros.created && pros.name === 'Breeder prospects');
  const same = await resolveList(env, { new_list: '  breeder   PROSPECTS ' }, 'test');
  check('the same name in other case answers the list that has it', !same.created && same.id === pros.id);
  let bad = '';
  try { await resolveList(env, { list_id: 'nope' }); } catch (e) { bad = e.message; }
  check('an unknown list is refused', /no longer exists/.test(bad), bad);
  const P = pros.id;
  const sub = (id, email, status, list, name = null) => run(
    'INSERT INTO subscribers (id, email, name, source, status, unsub_token, created_at, list_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    id, email, name, 'import', status, `tok-${id}`, T, list);
  await sub('f1', 'fam1@family.test', 'subscribed', FAMILY_LIST, 'Fran Family');
  await sub('f2', 'fam2@family.test', 'contact', FAMILY_LIST);
  await sub('f3', 'fam3@family.test', 'unsubscribed', FAMILY_LIST);
  await sub('p1', 'pro1@kennel.test', 'subscribed', P, 'Pat Prospect');
  await sub('p2', 'pro2@kennel.test', 'subscribed', P);
  await sub('p3', 'pro3@kennel.test', 'contact', P);
  await sub('p4', 'pro4@kennel.test', 'unsubscribed', P);
  check('counts are per list', await audienceCount(env, 'subscribers') === 1 && await audienceCount(env, 'all') === 2
    && await audienceCount(env, 'subscribers', null, P) === 2 && await audienceCount(env, 'all', null, P) === 3);

  const mailTo = async () => (await db.prepare('SELECT to_addr FROM dev_mailbox ORDER BY to_addr').all()).results.map((m) => m.to_addr);
  const camp = (id, list = null) => run("INSERT INTO campaigns (id, subject, body, created_by, created_at, updated_at, list_id) VALUES (?, 'News', 'Hi {first name},', 'test', ?, ?, ?)", id, T, T, list);
  const send = async (id, audience, list) => { await db.exec('DELETE FROM dev_mailbox'); const n = await startCampaign(env, id, audience, list); await runCampaigns(env); return n; };

  await camp('l-pro', P);
  let n = await send('l-pro', 'subscribers', P);
  let to = await mailTo();
  check('a send to the prospect list reaches its subscribers only', n === 2 && to.join() === 'pro1@kennel.test,pro2@kennel.test', to.join());
  check('the campaign records its list', (await db.prepare("SELECT list_id, status FROM campaigns WHERE id = 'l-pro'").first()).list_id === P);
  const proMail = (await db.prepare("SELECT body FROM dev_mailbox WHERE to_addr = 'pro1@kennel.test'").first()).body;
  check('a prospect email carries the same unsubscribe link and mailing address', proMail.includes('https://portal.test/unsubscribe?t=tok-p1') && proMail.includes(ADDRESS));

  await camp('l-fam');
  n = await send('l-fam', 'subscribers', FAMILY_LIST);
  to = await mailTo();
  check('a send to the family list skips every prospect', n === 1 && to.join() === 'fam1@family.test', to.join());
  check('a family send records no list, meaning the family list', (await db.prepare("SELECT list_id FROM campaigns WHERE id = 'l-fam'").first()).list_id === null);

  await camp('l-fam-all');
  await send('l-fam-all', 'all', FAMILY_LIST);
  to = await mailTo();
  check('all contacts on the family list leaves out the prospects', to.join() === 'fam1@family.test,fam2@family.test', to.join());
  await camp('l-pro-all', P);
  await send('l-pro-all', 'all', P);
  to = await mailTo();
  check('all contacts on the prospect list leaves out the family', to.join() === 'pro1@kennel.test,pro2@kennel.test,pro3@kennel.test', to.join());

  await camp('l-pick');
  for (const sid of ['f1', 'p1']) await run('INSERT INTO campaign_picks (campaign_id, subscriber_id, picked_at) VALUES (?, ?, ?)', 'l-pick', sid, T);
  check('ticked people count only on the email\'s list', await audienceCount(env, 'selected', 'l-pick') === 1 && await audienceCount(env, 'selected', 'l-pick', P) === 1);
  await send('l-pick', 'selected', FAMILY_LIST);
  to = await mailTo();
  check('a selected send to the family list skips a ticked prospect', to.join() === 'fam1@family.test', to.join());

  // Someone moved to the family list after a prospect send starts is skipped, so that email stays on its list.
  await camp('l-moved', P);
  await db.exec('DELETE FROM dev_mailbox');
  await startCampaign(env, 'l-moved', 'subscribers', P);
  await run("UPDATE subscribers SET list_id = 'family' WHERE id = 'p2'");
  await runCampaigns(env);
  to = await mailTo();
  check('someone moved after the send started is skipped', to.join() === 'pro1@kennel.test', to.join());
  check('their send row is marked skipped', (await db.prepare("SELECT status FROM campaign_sends WHERE campaign_id = 'l-moved' AND subscriber_id = 'p2'").first()).status === 'skipped');
  const p2 = await db.prepare("SELECT status, unsub_token FROM subscribers WHERE id = 'p2'").first();
  check('a move changes nothing else about the person', p2.status === 'subscribed' && p2.unsub_token === 'tok-p2');

  // An unsubscribe from a prospect email stops every list email to that address.
  await unsubscribeToken(env, 'tok-p1');
  check('the unsubscribe link from a prospect email unsubscribes the address', (await db.prepare("SELECT status FROM subscribers WHERE id = 'p1'").first()).status === 'unsubscribed');
  await run("UPDATE subscribers SET list_id = 'family' WHERE id = 'p1'");
  await camp('l-after');
  await send('l-after', 'all', FAMILY_LIST);
  to = await mailTo();
  check('after unsubscribing, a later email to any list leaves the address out', !to.includes('pro1@kennel.test'), to.join());

  // A sign-up from the site is for the family list, so someone who left a prospect list rejoins the family list.
  await run("UPDATE subscribers SET list_id = ? WHERE id = 'p4'", P);
  const back = await addSubscriber(env, { email: 'pro4@kennel.test', source: 'site' });
  check('signing up again on the site rejoins the family list', back.result === 'resubscribed'
    && (await db.prepare("SELECT list_id FROM subscribers WHERE id = 'p4'").first()).list_id === 'family');
  check('a new sign-up goes to the family list', (await addSubscriber(env, { email: 'new@family.test', source: 'site' })).result === 'added'
    && (await db.prepare("SELECT list_id FROM subscribers WHERE email = 'new@family.test'").first()).list_id === 'family');
}

// Part 4 (--http) proves the admin routes: making a list, importing a file into a chosen or new list, moving the
// people ticked and a whole import, the list filter, a send to one list with its count, the refusals, and that staff
// cannot reach any of it. Sends land in the local test mailbox, because the local admin runs with EMAIL_MODE=log.
async function part4() {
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
  sql(`INSERT INTO settings (key, value) VALUES ('mailing_address', '${ADDRESS}') ON CONFLICT (key) DO NOTHING`);
  sql(`UPDATE people SET role = 'owner' WHERE email = '${me.email}'`);
  try {
    const fam0 = (await admin.get('/api/campaigns')).data.audiences.subscribers;
    // An address already on the family list, to show an import leaves it there.
    const kept = `kept-${stamp}@family.test`;
    check('an owner adds one person to the family list', (await admin.post('/api/subscribers', { email: kept, name: 'Kept Here' })).status === 201);
    const keptRow = sql(`SELECT id, list_id, unsub_token FROM subscribers WHERE email = '${kept}'`)[0];
    check('Add one person uses the family list', keptRow.list_id === 'family');

    // Import into a new list, in two parts as the screen sends a large file.
    const name = `Prospects ${stamp}`;
    const rows = [['Email', 'First name', 'Last name'], [`a-${stamp}@kennel.test`, 'Avery', 'Kennel'], [`b-${stamp}@kennel.test`, 'Blake', '']];
    let r = await admin.post('/api/subscribers/import', { cells: rows, part: 0, new_list: name });
    check('an import into a new list makes the list', r.status === 200 && r.data.list && r.data.list.name === name && r.data.added.subscribed === 2, JSON.stringify(r.data));
    const L = r.data.list.id, batch = r.data.batch;
    r = await admin.post('/api/subscribers/import', { cells: [rows[0], [`c-${stamp}@kennel.test`, 'Casey', ''], [kept, 'Kept', '']], part: 1, batch, list_id: L });
    check('the next part goes to the same list, and an address already here stays on its own list', r.status === 200 && r.data.added.subscribed === 1 && r.data.other_list === 1 && r.data.list.id === L, JSON.stringify(r.data));
    check('the imported people are on the new list', sql(`SELECT COUNT(*) AS n FROM subscribers WHERE list_id = '${L}' AND import_batch = '${batch}'`)[0].n === 3);
    check('the family address was not moved by the import', sql(`SELECT list_id FROM subscribers WHERE email = '${kept}'`)[0].list_id === 'family');
    check('the default import goes to the family list', (await admin.post('/api/subscribers/import', { csv: `email\nd-${stamp}@family.test\n` })).data.list.id === 'family'
      && sql(`SELECT list_id FROM subscribers WHERE email = 'd-${stamp}@family.test'`)[0].list_id === 'family');
    check('an import into an unknown list is refused', (await admin.post('/api/subscribers/import', { csv: 'email\nx@y.test\n', list_id: 'nope' })).status === 400);
    check('the family count did not take the new list\'s people', (await admin.get('/api/campaigns')).data.audiences.subscribers === fam0 + 2);

    // The list filter.
    let page = (await admin.get(`/api/subscribers?list=${L}`)).data;
    check('the list filter shows that list alone', page.list === L && page.rows.length === 3 && page.rows.every((x) => x.list_id === L), JSON.stringify(page.rows.map((x) => x.list_id)));
    check('the screen lists the lists and the imports', page.lists.some((x) => x.id === 'family') && page.lists.some((x) => x.id === L) && page.batches.some((b) => b.batch === batch && b.n === 3));
    check('All lists shows every list', (await admin.get('/api/subscribers?list=all&show=all')).data.rows.some((x) => x.list_id === 'family'));

    // Move the people ticked, to an existing list and to a new one.
    r = await admin.post('/api/subscribers/move', { ids: [keptRow.id], list_id: L });
    check('moving the people ticked moves them', r.status === 200 && r.data.moved === 1 && sql(`SELECT list_id FROM subscribers WHERE id = '${keptRow.id}'`)[0].list_id === L, JSON.stringify(r.data));
    const keptAfter = sql(`SELECT status, unsub_token, name FROM subscribers WHERE id = '${keptRow.id}'`)[0];
    check('a move keeps the person\'s state, name and unsubscribe link', keptAfter.status === 'subscribed' && keptAfter.unsub_token === keptRow.unsub_token && keptAfter.name === 'Kept Here');
    check('the move has its audit row', sql(`SELECT 1 FROM audit_log WHERE action = 'subscriber.move' AND entity_id = '${L}'`).length >= 1);
    const other = `Second ${stamp}`;
    r = await admin.post('/api/subscribers/move', { batch, new_list: other });
    check('a whole import moves to a new list named on the spot', r.status === 200 && r.data.moved === 3 && r.data.list.created && r.data.list.name === other, JSON.stringify(r.data));
    const L2 = r.data.list.id;
    r = await admin.post('/api/subscribers/move', { batch, list_id: L });
    check('and moves back', r.data.moved === 3 && sql(`SELECT COUNT(*) AS n FROM subscribers WHERE import_batch = '${batch}' AND list_id = '${L}'`)[0].n === 3);
    check('a move with nobody chosen is refused', (await admin.post('/api/subscribers/move', { list_id: L })).status === 400);
    check('a move with no list chosen is refused', (await admin.post('/api/subscribers/move', { batch })).status === 400);
    check('a new list needs a name that is not taken', (await admin.post('/api/mailing-lists', { name: other.toUpperCase() })).status === 400);
    check('a list can be made with nobody on it', (await admin.post('/api/mailing-lists', { name: `Empty ${stamp}` })).status === 201);

    // A send to the new list. L holds the three imported people and the kept address.
    r = await admin.post('/api/campaigns', { subject: `Prospects ${stamp}`, body: 'Hi {first name},\n\nList your puppies with us.', list_id: L });
    check('a draft is made for a chosen list', r.status === 201 && sql(`SELECT list_id FROM campaigns WHERE id = '${r.data.id}'`)[0].list_id === L);
    const cid = r.data.id;
    let draft = (await admin.get('/api/campaigns')).data.campaigns.find((x) => x.id === cid);
    check('the draft carries its list and that list\'s counts', draft.list_id === L && draft.audiences.subscribers === 4, JSON.stringify(draft.audiences));
    check('a send with the family count is refused', (await admin.post(`/api/campaigns/${cid}/send`, { audience: 'subscribers', confirm_count: fam0 + 2, list_id: L })).status === 400);
    check('a send naming another list is refused', (await admin.post(`/api/campaigns/${cid}/send`, { audience: 'subscribers', confirm_count: 4, list_id: 'family' })).status === 400);
    r = await admin.put(`/api/campaigns/${cid}/list`, { list_id: L2 });
    check('a draft moves to another list', r.status === 200 && (await admin.get('/api/campaigns')).data.campaigns.find((x) => x.id === cid).audiences.subscribers === 0);
    await admin.put(`/api/campaigns/${cid}/list`, { list_id: L });
    check('a draft cannot name an unknown list', (await admin.put(`/api/campaigns/${cid}/list`, { list_id: 'nope' })).status === 400);
    r = await admin.post(`/api/campaigns/${cid}/send`, { audience: 'subscribers', confirm_count: 4, list_id: L });
    check('the send to the list starts with its count', r.status === 200 && r.data.total === 4, JSON.stringify(r.data));
    let st = null;
    for (let i = 0; i < 20; i += 1) { st = sql(`SELECT status FROM campaigns WHERE id = '${cid}'`)[0].status; if (st === 'sent') break; await sleep(500); }
    const sentTo = sql(`SELECT s.list_id, cs.status FROM campaign_sends cs JOIN subscribers s ON s.id = cs.subscriber_id WHERE cs.campaign_id = '${cid}'`);
    check('every send row is on that list and was sent', st === 'sent' && sentTo.length === 4 && sentTo.every((x) => x.list_id === L && x.status === 'sent'), JSON.stringify(sentTo));
    const hist = (await admin.get('/api/campaigns')).data.campaigns.find((x) => x.id === cid);
    check('the history names the list', hist.list_id === L && hist.list_name === name);

    // A selected send to the family list skips a ticked person on another list.
    const fid = (await admin.post('/api/campaigns', { subject: `Family ${stamp}`, body: 'Hello.' })).data.id;
    const famOne = sql(`SELECT id FROM subscribers WHERE email = 'd-${stamp}@family.test'`)[0].id;
    r = await admin.put(`/api/campaigns/${fid}/picks`, { add: [famOne, keptRow.id] });
    check('ticked people on another list are not counted', r.status === 200 && r.data.selected === 1, JSON.stringify(r.data));
    r = await admin.post(`/api/campaigns/${fid}/send`, { audience: 'selected', confirm_count: 1 });
    check('the selected family send reaches only the family person', r.status === 200 && r.data.total === 1
      && sql(`SELECT subscriber_id FROM campaign_sends WHERE campaign_id = '${fid}'`).map((x) => x.subscriber_id).join() === famOne);

    // The unsubscribe link in a prospect email.
    const tok = sql(`SELECT unsub_token FROM subscribers WHERE email = 'a-${stamp}@kennel.test'`)[0].unsub_token;
    const un = await fetch(`${PORTAL}/unsubscribe`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: `t=${tok}` });
    check('the unsubscribe link works for a prospect', un.status === 200 && sql(`SELECT status FROM subscribers WHERE email = 'a-${stamp}@kennel.test'`)[0].status === 'unsubscribed');
    draft = (await admin.get('/api/campaigns')).data;
    check('the unsubscribed prospect leaves the list\'s count', draft.by_list[L].subscribers === 3, JSON.stringify(draft.by_list[L]));

    // Staff reach none of it.
    sql(`UPDATE people SET role = 'staff' WHERE email = '${me.email}'`);
    check('staff cannot move people', (await admin.post('/api/subscribers/move', { batch, list_id: 'family' })).status === 403);
    check('staff cannot make a list', (await admin.post('/api/mailing-lists', { name: `Staff ${stamp}` })).status === 403);
    check('staff cannot import', (await admin.post('/api/subscribers/import', { csv: 'email\nz@z.test\n' })).status === 403);
    check('staff cannot change a draft\'s list', (await admin.put(`/api/campaigns/${cid}/list`, { list_id: 'family' })).status === 403);
  } finally {
    sql(`UPDATE people SET role = '${role}' WHERE email = '${me.email}'`);
  }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await part1();
await part3();
if (process.argv.includes('--http')) { await part2(); await part4(); }
console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
