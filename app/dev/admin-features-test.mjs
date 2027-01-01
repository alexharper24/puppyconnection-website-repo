// The admin features of plan P3 (P3.1 to P3.9 and the sortable lists), against the running
// local Workers.
//
//   node app/dev/admin-features-test.mjs
//
// Needs pc-portal on 8787 and pc-admin on 8788, as for the other suites. Part 1 needs no
// server. It loads the admin Worker in this process and calls EVERY route in its router with
// no operator identity, and again with a signed-in address that is not an operator, and every
// call must answer 403 without reading the database. A route added later is picked up from the
// router itself, so it cannot ship without passing. Part 2 runs the features over HTTP with
// real breeders, and checks the CSV downloads cannot carry a spreadsheet formula.
//
// The suite publishes listing terms to test them, then publishes Amber's placeholder again at
// the end, so the terms page is back to its marked placeholder for the other suites, and puts the
// starting draft back.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client, mailLink, usePasswordLink, signIn } from './e2e.mjs';
import { csvCell, toCsv } from '../lib/csv.js';
import { publisher } from '../lib/publish.js';
import { TERMS_PLACEHOLDER } from '../lib/store.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '..');
const WRANGLER = process.env.WRANGLER_JS || path.resolve(APP, '../../teapup-website-repo/admin/node_modules/wrangler/bin/wrangler.js');
const PORTAL = process.env.PORTAL || 'http://localhost:8787';
const ADMIN = process.env.ADMIN || 'http://localhost:8788';
const JPG = new Uint8Array(fs.readFileSync(path.join(HERE, 'fixtures/gps-test.jpg')));
// The same photo at 1,200 by 800, over the 1,000 px floor a mom or dad photo has to meet.
const BIG = new Uint8Array(fs.readFileSync(path.join(HERE, 'fixtures/gps-test-1200.jpg')));

let fails = 0, passes = 0;
function check(label, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? `\n      ${detail}` : ''}`);
  if (ok) passes += 1; else fails += 1;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function sql(command) {
  const out = execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', 'puppyconnection', '--local', '--persist-to', path.join(APP, '.state'),
    '--config', path.join(APP, 'portal/wrangler.jsonc'), '--json', '--command', command], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
}

// ---------------------------------------------------------------- part 1, operator only
async function operatorOnly() {
  const src = fs.readFileSync(path.join(APP, 'admin/worker.js'), 'utf8');
  const routes = [...src.matchAll(/\['(GET|POST|PUT|DELETE)', \/\^(.*?)\$\/, (\w+|null|\(r)/g)].map((m) => {
    const p = m[2].replace(/\(\[\\w-\]\+\)/g, 'id1').replace(/\(\\w\+\)/g, 'job1').replace(/\(([\w-]+)(\|[\w-]+)*\)/g, '$1')
      .replace(/\\\//g, '/').replace(/\\\./g, '.');
    return { method: m[1], path: p, name: m[3] };
  });
  const NEW = ['/api/breeders/id1/notes', '/api/litters/id1', '/api/breeds', '/api/breeds/id1', '/api/terms', '/api/terms/draft', '/api/terms/publish',
    '/api/site', '/api/site/publish', '/api/email-log', '/api/reports', '/api/reports/months.csv', '/api/checkouts/id1/refund',
    '/api/checkouts/id1/dispute', '/api/attention'];
  check(`part 1 finds every new P3 route in the admin router (${routes.length} routes in all)`, NEW.every((n) => routes.some((r) => r.path === n)),
    `missing: ${NEW.filter((n) => !routes.some((r) => r.path === n)).join(', ')}`);
  const { default: worker } = await import(new URL('../admin/worker.js', import.meta.url));
  let touched = 0;
  const trapDb = { prepare() { touched += 1; throw new Error('the database was read before the identity check'); } };
  // A signed-in address the people table does not know: identity resolves, and the lookup finds nobody.
  const strangerDb = {
    prepare(q) {
      if (!/FROM people/i.test(q)) { touched += 1; throw new Error(`read ${q.slice(0, 40)} before the operator check`); }
      return { bind: () => ({ first: async () => null }) };
    },
  };
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  const envs = [
    ['no identity (Access not configured, a breeder cookie on the request)', { DEV_MODE: 'staging', ACCESS_TEAM_DOMAIN: 'PASTE_TEAM_DOMAIN', ACCESS_AUD: 'PASTE_APPLICATION_AUD', DB: trapDb }, 'https://admin.example.test', { cookie: '__Host-pc_session=abc' }],
    ['a signed-in address that is not an operator', { DEV_MODE: 'local', DEV_IDENTITY: 'stranger@breeders.test', DB: strangerDb }, 'http://localhost:8788', {}],
  ];
  for (const [label, env, origin, headers] of envs) {
    const bad = [];
    touched = 0;
    for (const r of routes) {
      const init = { method: r.method, headers: { origin, accept: 'application/json', ...headers } };
      if (r.method !== 'GET') { init.body = '{}'; init.headers['content-type'] = 'application/json'; }
      const res = await worker.fetch(new Request(origin + r.path, init), env, ctx);
      if (res.status !== 403) bad.push(`${r.method} ${r.path} ${res.status}`);
    }
    check(`part 1 every admin route answers 403 to ${label}`, !bad.length && touched === 0, `${bad.join('; ')} touched=${touched}`);
  }
}

// ---------------------------------------------------------------- part 2 helpers
async function call(c, method, p, body, extra) {
  for (let i = 0; i < 3; i += 1) {
    const r = await c.req(method, p, body, extra);
    if (r.status !== 429 || !/wait a minute/.test(r.data?.error || '')) return r;
    console.log('      (rate limited, waiting a minute)');
    await sleep(62000);
  }
  throw new Error(`${p} stayed rate limited`);
}
const admin = new Client(ADMIN);
const img = (c, p) => c.req('POST', p, JPG, { headers: { 'content-type': 'image/jpeg' } });
async function breeder(tag, approve, name) {
  const stamp = `${tag}-${Date.now().toString(36)}`;
  const email = `adm-${stamp}@breeders.test`;
  const business = name || `Admin Test Kennel ${stamp}`;
  const c = new Client(PORTAL);
  await call(c, 'POST', '/auth/signup', { email, business_name: business });
  await usePasswordLink(c, await mailLink(email));
  const me = (await c.get('/api/me')).data;
  await c.put('/api/profile', { version: me.profile.version, business_name: business, public_phone: '555-0103', city: 'Nappanee', state: 'IN' });
  await c.post('/api/profile/submit', { accept_terms: true, confirm_seller: true, reference: { name: 'Dr. Sam Example', role: 'vet', contact: '(260) 555-0199' } });
  if (approve) await admin.post(`/api/breeders/${me.id}/approve`, {});
  return { c, id: me.id, email, name: business };
}
async function pay(c, ids) {
  const co = (await c.post('/api/checkouts', { puppy_ids: ids })).data;
  const sp = new URL(co.url).pathname;
  const r = await c.req('POST', `${sp}/pay`, new URLSearchParams({ webhook: '1' }), { headers: { 'content-type': 'application/x-www-form-urlencoded' } });
  await c.get(new URL(r.location).pathname + new URL(r.location).search);
  return co.checkout_id;
}
async function listedPuppy(b, name) {
  const litter = (await b.c.post('/api/litters', { breed_id: 'breed-havanese', born_on: '2026-11-01' })).data.id;
  const id = (await b.c.post('/api/puppies', { sex: 'female', color: 'Red', litter_id: litter, name, price: '1500' })).data.id;
  await img(b.c, `/api/puppies/${id}/photos`);
  return { litter, id };
}
const detail = async (id) => (await admin.get(`/api/breeders/${id}`)).data;
const pupOf = async (b, id) => (await b.c.get('/api/listings')).data.litters.flatMap((l) => l.puppies).find((p) => p.id === id);
const mailTo = async (email) => (await new Client(PORTAL).get(`/dev/mail.json?to=${encodeURIComponent(email)}`)).data;
const exportText = async () => JSON.stringify((await admin.get('/api/export')).data);

/** A CSV parsed into rows of cells, quotes removed. */
function parseCsv(text) {
  const rows = []; let row = [], cell = '', q = false;
  const s = text.replace(/^﻿/, '');
  for (let i = 0; i < s.length; i += 1) {
    const ch = s[i];
    if (q) { if (ch === '"' && s[i + 1] === '"') { cell += '"'; i += 1; } else if (ch === '"') q = false; else cell += ch; continue; }
    if (ch === '"') q = true; else if (ch === ',') { row.push(cell); cell = ''; } else if (ch === '\r') { /* skip */ } else if (ch === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

async function features() {
  const A = await breeder('a', true);
  const B = await breeder('b', true);
  const C = await breeder('c', false);
  const a1 = await listedPuppy(A, 'Biscuit');
  const coA = await pay(A.c, [a1.id]);
  const b1 = await listedPuppy(B, 'Clover');
  const coB = await pay(B.c, [b1.id]);

  // ---------------------------------------------------------------- P3.1 editing on their behalf
  let d = await detail(A.id);
  const badSite = await admin.put(`/api/breeders/${A.id}/profile`, { version: d.breeder.profile_version, business_name: A.name, website_url: 'ftp://kennel.test' });
  const portalSite = await A.c.put('/api/profile', { version: d.breeder.profile_version, business_name: A.name, website_url: 'ftp://kennel.test' });
  check('P3.1 the operator profile edit refuses what the portal refuses, with the same words', badSite.status === 400 && badSite.data.error === portalSite.data.error, JSON.stringify([badSite.data, portalSite.data]));
  const prof = await admin.put(`/api/breeders/${A.id}/profile`, { version: d.breeder.profile_version, business_name: A.name, public_phone: '555-0199', city: 'Nappanee', state: 'IN' });
  d = await detail(A.id);
  check('P3.1 an operator changes the public phone and it saves', prof.status === 200 && d.breeder.public_phone === '555-0199', JSON.stringify(prof.data).slice(0, 160));
  check('P3.1 the profile change is audited under the operator', d.audit.some((a) => a.action === 'profile.update' && a.actor_type === 'operator'));
  check('P3.1 the breeder is emailed about the contact change at their sign-in address', (await mailTo(A.email)).some((m) => /contact details were changed/.test(m.subject) && /Puppy Connection team/.test(m.body)));

  const litter = d.litters.find((l) => l.id === a1.litter);
  const badDate = await admin.put(`/api/litters/${a1.litter}`, { born_on: 'last week', version: litter.version });
  check('P3.1 a litter edit uses the portal rules (a bad date is refused)', badDate.status === 400 && /YYYY-MM-DD/.test(badDate.data.error), JSON.stringify(badDate.data));
  const lit = await admin.put(`/api/litters/${a1.litter}`, { born_on: '2026-08-01', mom_weight_lb: '18', version: litter.version });
  d = await detail(A.id);
  const litAfter = d.litters.find((l) => l.id === a1.litter);
  check('P3.1 an operator edits a litter, it keeps its breeder and breed', lit.status === 200 && litAfter.born_on === '2026-08-01' && litAfter.mom_weight_lb === 18 && litAfter.breeder_id === A.id && litAfter.breed_id === 'breed-havanese',
    JSON.stringify([lit.data, litAfter.born_on, litAfter.mom_weight_lb]));
  check('P3.1 the litter edit is audited under the operator', d.audit.some((a) => a.action === 'litter.update' && a.actor_type === 'operator' && a.entity_id === a1.litter));
  const staleLit = await admin.put(`/api/litters/${a1.litter}`, { born_on: '2026-08-02', version: litter.version });
  check('P3.1 a stale litter edit answers 409', staleLit.status === 409);

  let pp = d.litters.flatMap((l) => l.puppies).find((p) => p.id === a1.id);
  const noName = await admin.put(`/api/puppies/${a1.id}`, { name: '', version: pp.version });
  const badUrl = await admin.put(`/api/puppies/${a1.id}`, { breeder_url: 'javascript:alert(1)', version: pp.version });
  check('P3.1 a puppy edit uses the portal rules (no name, a bad link)', noName.status === 400 && /name/.test(noName.data.error) && badUrl.status === 400, JSON.stringify([noName.data, badUrl.data]));
  const pupEdit = await admin.put(`/api/puppies/${a1.id}`, { color: 'Chocolate merle', includes: ['Vet exam', 'Microchip'], deposit: '200', version: pp.version });
  const seen = await pupOf(A, a1.id);
  check('P3.1 an operator edits a puppy and the breeder sees it, untouched fields kept', pupEdit.status === 200 && seen.color === 'Chocolate merle' && seen.includes.join() === 'Vet exam,Microchip'
    && seen.deposit_cents === 20000 && seen.price_cents === 150000 && seen.name === 'Biscuit' && seen.breeder_id === A.id, JSON.stringify([pupEdit.data, seen.color, seen.includes, seen.price_cents]));
  d = await detail(A.id);
  check('P3.1 the puppy edit is audited under the operator', d.audit.some((a) => a.action === 'puppy.update' && a.actor_type === 'operator' && a.entity_id === a1.id));

  // ---------------------------------------------------------------- P3.2 private notes
  const secret = `Private note ${Date.now().toString(36)} about their kennel visit`;
  check('P3.2 an empty note is refused', (await admin.post(`/api/breeders/${A.id}/notes`, { body: '  ' })).status === 400);
  await admin.post(`/api/breeders/${A.id}/notes`, { body: `${secret} (first)` });
  await sleep(1100);
  const notes = await admin.post(`/api/breeders/${A.id}/notes`, { body: `${secret} (second)` });
  check('P3.2 notes list newest first, with the author and time', notes.status === 201 && notes.data.length === 2 && /second/.test(notes.data[0].body)
    && notes.data[0].author === 'amber@puppyconnection.test' && !!notes.data[0].created_at, JSON.stringify(notes.data).slice(0, 200));
  check('P3.2 the breeder drawer carries them', (await detail(A.id)).notes.length === 2);
  check('P3.2 a note on a breeder that does not exist answers 404', (await admin.post('/api/breeders/no-such-breeder/notes', { body: 'x' })).status === 404);
  const breederSees = JSON.stringify([(await A.c.get('/api/me')).data, (await A.c.get('/api/listings')).data, (await A.c.get('/api/account')).data, (await A.c.get('/api/checkouts')).data]);
  check('P3.2 the breeder never sees a note anywhere in the portal', !breederSees.includes(secret));
  check('P3.2 the site export holds no note', !(await exportText()).includes(secret));
  check('P3.2 the audit row records that a note was added, not what it says', !JSON.stringify((await admin.get('/api/audit')).data).includes(secret)
    && (await detail(A.id)).audit.some((a) => a.action === 'breeder.note'));

  // ---------------------------------------------------------------- P3.3 breeds
  const stamp = Date.now().toString(36);
  const breeds = (await admin.get('/api/breeds')).data;
  const hav = breeds.find((b) => b.id === 'breed-havanese');
  check('P3.3 breeds list with live counts', !!hav && hav.live >= 2 && hav.puppies >= hav.live && typeof hav.breeders === 'number', JSON.stringify(hav));
  const add = await admin.post('/api/breeds', { name: `Test Doodle ${stamp}`, guide: 'A friendly test breed.\n\nSecond paragraph.' });
  check('P3.3 an operator adds a breed, its slug made from the name', add.status === 201 && add.data.slug === `test-doodle-${stamp}`, JSON.stringify(add.data));
  const dupName = await admin.post('/api/breeds', { name: `test doodle ${stamp}` });
  const dupSlug = await admin.post('/api/breeds', { name: `Another ${stamp}`, slug: `test-doodle-${stamp}` });
  check('P3.3 a second breed with the same name or the same address is refused', dupName.status === 400 && dupSlug.status === 400 && /address/.test(dupSlug.data.error), JSON.stringify([dupName.data, dupSlug.data]));
  const ren = await admin.put(`/api/breeds/${add.data.id}`, { name: `Test Poodle Mix ${stamp}`, guide: 'Rewritten guide.' });
  const after = (await admin.get('/api/breeds')).data.find((b) => b.id === add.data.id);
  check('P3.3 rename and guide edit save, and the address stays the same', ren.status === 200 && after.name === `Test Poodle Mix ${stamp}` && after.slug === `test-doodle-${stamp}` && after.guide === 'Rewritten guide.' && !!after.guide_updated_at,
    JSON.stringify(after));
  check('P3.3 renaming onto an existing breed is refused', (await admin.put(`/api/breeds/${add.data.id}`, { name: 'Havanese' })).status === 400);
  check('P3.3 breeders can pick the new breed in the portal', (await A.c.get('/api/breeds')).data.some((b) => b.id === add.data.id));

  // ---------------------------------------------------------------- P3.4 terms
  const t0 = (await admin.get('/api/terms')).data;
  check('P3.4 the terms screen starts from the version on file, marked as a placeholder', !!t0.current.version && /REPLACE THIS/.test(t0.current.body) && (await A.c.get('/api/me')).data.terms.needs_accept === false,
    JSON.stringify(t0.current));
  // The starting draft carries Amber's photo standard (workplan A14), so it differs from the version
  // on file. Put the current text back in the draft to test the refusal.
  await admin.put('/api/terms/draft', { body: t0.current.body });
  check('P3.4 publishing a draft identical to the current terms is refused', (await admin.post('/api/terms/publish', {})).status === 400);
  const newText = `Test terms ${stamp}. Listings must describe real puppies.\n\nThis is a test version written by the admin suite.`;
  await admin.put('/api/terms/draft', { body: newText });
  const pub = await admin.post('/api/terms/publish', {});
  const v1 = pub.data.current.version;
  check('P3.4 the draft publishes as a new version and becomes current', pub.status === 200 && v1 !== t0.current.version && pub.data.current.body === newText, JSON.stringify(pub.data.current).slice(0, 200));
  let meA = (await A.c.get('/api/me')).data;
  check('P3.4 an approved breeder is now asked to accept it, with the new text', meA.terms.needs_accept === true && meA.terms.version === v1 && meA.terms.body === newText);
  check('P3.4 and is not blocked from anything meanwhile', (await A.c.get('/api/listings')).status === 200 && (await A.c.post('/api/litters', { breed_id: 'breed-havanese', born_on: '2026-11-01' })).status === 201);
  const termsPage = await (await fetch(`${PORTAL}/terms`)).text();
  check('P3.4 /terms shows the published text and drops the placeholder flag', termsPage.includes(`Test terms ${stamp}.`) && !/Draft, waiting on Amber/.test(termsPage) && termsPage.includes(`Terms version on file: ${v1}`));
  check('P3.4 accepting an older version answers 409', (await A.c.post('/api/terms/accept', { version: t0.current.version })).status === 409);
  const acc = await A.c.post('/api/terms/accept', { version: v1 });
  meA = acc.data;
  check('P3.4 accepting the current version clears the banner', acc.status === 200 && meA.terms.needs_accept === false && meA.terms.accepted_version === v1);
  check('P3.4 the acceptance is audited', (await detail(A.id)).audit.some((a) => a.action === 'terms.accept' && a.actor_type === 'breeder'));
  const t1 = (await admin.get('/api/terms')).data;
  check('P3.4 the terms screen counts who is on the current version', t1.accepted >= 1 && t1.waiting >= 1 && t1.versions.some((v) => v.version === v1), JSON.stringify([t1.accepted, t1.waiting]));
  const D = await breeder('d', false);
  check('P3.4 a new sign-up accepts the current version when they submit', (await D.c.get('/api/me')).data.terms.needs_accept === false && (await detail(D.id)).breeder.terms_version === v1);

  // ---------------------------------------------------------------- A6 seller confirmation
  check('A6 a submitted sign-up stores the date they confirmed they are the seller', !!(await detail(D.id)).breeder.seller_confirmed_at &&
    (await D.c.get('/api/me')).data.terms.seller_confirmed === true);
  const S = await breeder('s', false);
  const eMe = (await S.c.get('/api/me')).data;
  sql(`UPDATE breeders SET profile_submitted_at = NULL, seller_confirmed_at = NULL WHERE id = '${eMe.id}'`);
  const noBox = await S.c.post('/api/profile/submit', { accept_terms: true, reference: { name: 'Dr. Sam Example', role: 'vet', contact: '(260) 555-0199' } });
  check('A6 submitting without the seller box is refused and stores nothing', noBox.status === 400 && /seller/.test(noBox.data.error) &&
    !(await detail(S.id)).breeder.profile_submitted_at && !(await detail(S.id)).breeder.seller_confirmed_at, JSON.stringify(noBox.data));
  // A breeder from before the box, on the current terms, is asked once through the terms banner.
  sql(`UPDATE breeders SET seller_confirmed_at = NULL WHERE id = '${A.id}'`);
  meA = (await A.c.get('/api/me')).data;
  check('A6 a breeder on the current terms with no confirmation is asked through the same banner', meA.terms.needs_accept === true && meA.terms.accepted_version === v1 && meA.terms.seller_confirmed === false);
  const refused = await A.c.post('/api/terms/accept', { version: v1 });
  check('A6 accepting the terms without ticking the box is refused', refused.status === 400 && /seller/.test(refused.data.error) && !(await detail(A.id)).breeder.seller_confirmed_at);
  const confirmed = await A.c.post('/api/terms/accept', { version: v1, confirm_seller: true });
  const aRow = (await detail(A.id)).breeder;
  check('A6 ticking it stores the date, clears the banner, and is audited', confirmed.status === 200 && confirmed.data.terms.needs_accept === false && !!aRow.seller_confirmed_at &&
    sql(`SELECT after_json FROM audit_log WHERE entity_id = '${A.id}' AND action = 'terms.accept' ORDER BY id DESC LIMIT 1`).some((a) => JSON.parse(a.after_json).seller_confirmed_at === aRow.seller_confirmed_at));
  const firstDate = aRow.seller_confirmed_at;
  await A.c.post('/api/terms/accept', { version: v1, confirm_seller: true });
  check('A6 the box is ticked once, so a second acceptance keeps the first date', (await detail(A.id)).breeder.seller_confirmed_at === firstDate);
  const adminJs = await (await fetch(`${ADMIN}/admin.js`)).text();
  check('A6 the admin breeder drawer shows the date the breeder confirmed', adminJs.includes("fx('Confirmed seller'"));

  // ---------------------------------------------------------------- P3.8 refunds and disputes
  const before = await pupOf(A, a1.id);
  check('P3.8 the paid puppy is live before the refund', before.is_public === true);
  check('P3.8 a refund needs a private reason', (await admin.post(`/api/checkouts/${coA}/refund`, {})).status === 400);
  const ref = await admin.post(`/api/checkouts/${coA}/refund`, { reason: 'Breeder asked, test' });
  const refunded = await pupOf(A, a1.id);
  check('P3.8 the operator refunds the payment through the provider', ref.status === 200 && /refunded, 1 off the site/.test(ref.data.result), JSON.stringify(ref.data));
  check('P3.8 the puppy is off the site, payment refunded, back to a draft', !refunded.is_public && refunded.payment_state === 'refunded' && refunded.publication_state === 'draft',
    JSON.stringify([refunded.is_public, refunded.payment_state, refunded.publication_state]));
  check('P3.8 the public export no longer has it', !(await admin.get('/api/export')).data.listings.some((l) => l.slug === refunded.slug));
  const pays = (await admin.get('/api/checkouts')).data;
  check('P3.8 the payment shows as refunded', pays.find((c) => c.id === coA).payment_status === 'refunded');
  d = await detail(A.id);
  check('P3.8 the refund is audited under the operator, with the reason', d.audit.some((a) => a.action === 'payment.refund' && a.actor_type === 'operator'));
  const auditRow = sql(`SELECT after_json FROM audit_log WHERE action = 'payment.refund' AND entity_id = '${coA}'`)[0];
  check('P3.8 the audit row keeps the reason', /Breeder asked, test/.test(auditRow?.after_json || ''), JSON.stringify(auditRow));
  check('P3.8 the breeder is emailed that the payment was refunded', (await mailTo(A.email)).some((m) => /listing payment was refunded/.test(m.subject) && /Biscuit/.test(m.body)));
  check('P3.8 the event went through handleEvent like a Stripe webhook', sql("SELECT COUNT(*) AS n FROM stripe_events WHERE type = 'charge.refunded' AND result LIKE 'refunded%'")[0].n >= 1);
  check('P3.8 a second refund is refused', (await admin.post(`/api/checkouts/${coA}/refund`, { reason: 'again' })).status === 400);
  check('P3.8 the breeder can pay to list it again', refunded.pay_block === null, refunded.pay_block);

  const dOpen = await admin.post(`/api/checkouts/${coB}/dispute`, { action: 'open', reason: 'fraudulent' });
  let payB = (await admin.get('/api/checkouts')).data.find((c) => c.id === coB);
  check('P3.8 a dispute is recorded and shown on the payment', dOpen.status === 200 && payB.payment_status === 'disputed' && payB.dispute_status === 'needs_response' && payB.dispute_open === 1, JSON.stringify(payB));
  check('P3.8 a dispute leaves the listing up', (await pupOf(B, b1.id)).is_public === true);
  check('P3.8 a second open dispute on the same payment is refused', (await admin.post(`/api/checkouts/${coB}/dispute`, { action: 'open' })).status === 400);
  const att0 = (await admin.get('/api/attention')).data;
  check('P3.9 an open dispute is in needs attention', att0.open_disputes >= 1);
  await admin.post(`/api/checkouts/${coB}/dispute`, { action: 'won' });
  payB = (await admin.get('/api/checkouts')).data.find((c) => c.id === coB);
  check('P3.8 closing it as won records that', payB.payment_status === 'dispute_won' && payB.dispute_status === 'won' && payB.dispute_open === 0, JSON.stringify(payB));
  const fresh = (await A.c.post('/api/puppies', { sex: 'female', color: 'Red', litter_id: a1.litter, name: 'Unpaid', price: '100' })).data.id;
  await img(A.c, `/api/puppies/${fresh}/photos`);
  const unpaid = (await A.c.post('/api/checkouts', { puppy_ids: [fresh] })).data.checkout_id;
  const r1 = await admin.post(`/api/checkouts/${unpaid}/refund`, { reason: 'x' });
  const r2 = await admin.post(`/api/checkouts/${unpaid}/dispute`, { action: 'open' });
  check('P3.8 a checkout with no payment cannot be refunded or disputed', !!unpaid && r1.status === 400 && r2.status === 400 && /no payment/.test(r1.data.error), JSON.stringify([unpaid, r1.data, r2.data]));
  check('P3.8 refunding a checkout that does not exist answers 404', (await admin.post('/api/checkouts/no-such-checkout/refund', { reason: 'x' })).status === 404);

  // ---------------------------------------------------------------- P3.5 publish
  const s0 = (await admin.get('/api/site')).data;
  check('P3.5 the publish screen shows changes waiting', s0.waiting > 0 && s0.mode === 'mark', JSON.stringify(s0).slice(0, 200));
  sql("UPDATE site_state SET last_error = 'test failure from the admin suite' WHERE id = 1");
  const att1 = (await admin.get('/api/attention')).data;
  check('P3.9 a failed publish is in needs attention', att1.publish_error && att1.publish_error.error === 'test failure from the admin suite');
  const pubNow = await admin.post('/api/site/publish', {});
  check('P3.5 Publish now marks the site published and clears the error', pubNow.status === 200 && pubNow.data.ok && pubNow.data.site.waiting === 0 && !pubNow.data.site.last_error && pubNow.data.site.last_publish_sha === 'marked',
    JSON.stringify(pubNow.data).slice(0, 200));
  check('P3.5 the publish is audited', (await admin.get('/api/site')).data.recent[0]?.ok === true);
  let failed = null;
  try { await publisher({ PUBLISH_MODE: 'portal' }).publish({}, 1); } catch (e) { failed = e.message; }
  check('P3.5 the portal publisher (for P4.4) fails clearly without its service binding', /service binding is missing/.test(failed || ''), failed);

  // ---------------------------------------------------------------- P3.9 needs attention
  sql("INSERT INTO job_runs (job, last_run_at, last_error) VALUES ('backup', '2026-10-05T13:00:00Z', 'test job failure') ON CONFLICT (job) DO UPDATE SET last_error = excluded.last_error");
  await B.c.post('/api/account/close', { reason: 'admin suite' });
  const att = (await admin.get('/api/attention')).data;
  check('P3.9 a failed job is in needs attention', att.failed_jobs.some((j) => j.job === 'backup' && j.last_error === 'test job failure'));
  check('P3.9 waiting approvals and close requests are counted', att.queue >= 1 && att.close_requests >= 1, JSON.stringify([att.queue, att.close_requests]));
  const cc = att.contact_changes.find((x) => x.breeder_id === A.id);
  check('P3.9 a contact change in the last week names the breeder, the field and who made it', !!cc && cc.fields.includes('Public phone') && cc.by.includes('operator'), JSON.stringify(cc));
  check('P3.9 a breeder filling in the profile before submitting is not counted', !att.contact_changes.some((x) => x.breeder_id === D.id));
  sql("UPDATE job_runs SET last_error = NULL WHERE job = 'backup'");
  await B.c.post('/api/account/close/withdraw', {});

  // ---------------------------------------------------------------- P3.6 email log
  const log = (await admin.get('/api/email-log')).data;
  check('P3.6 the email log lists sends with status, template and recipient', log.rows.length > 0 && log.total >= log.rows.length && ['to_addr', 'template', 'status', 'sent_at'].every((k) => k in log.rows[0]));
  const mine = (await admin.get(`/api/email-log?q=${encodeURIComponent(A.email)}`)).data;
  check('P3.6 searching by address finds only that address', mine.rows.length >= 3 && mine.rows.every((m) => m.to_addr === A.email) && mine.rows.some((m) => m.template === 'listing_refunded'),
    JSON.stringify(mine.rows.map((m) => m.template)));

  // ---------------------------------------------------------------- P3.7 reports and CSV safety
  check('P3.7 csvCell prefixes = + - @ tab and carriage return, and leaves numbers alone',
    csvCell('=1+1') === "'=1+1" && csvCell('+SUM(A1)') === "'+SUM(A1)" && csvCell('-2+3') === "'-2+3" && csvCell('@cmd') === "'@cmd"
    && csvCell('\t=x') === "'\t=x" && csvCell(-5) === '-5' && csvCell(12) === '12' && csvCell('a,b') === '"a,b"' && csvCell('say "hi"') === '"say ""hi"""' && csvCell(null) === '',
    JSON.stringify([csvCell('=1+1'), csvCell('\t=x'), csvCell('a,b')]));
  check('P3.7 toCsv quotes a risky cell that also needs quoting', toCsv(['h'], [['=HYPERLINK("x","y")']]) === `h\r\n"'=HYPERLINK(""x"",""y"")"\r\n`);
  const E = await breeder('e', true, `=HYPERLINK("http://evil.test","Kennel ${stamp}")`);
  const eLitter = (await E.c.post('/api/litters', { breed_id: add.data.id, born_on: '2026-11-01' })).data.id;
  const evil = ['+SUM(1,2)', '-2+3', '@cmd'];
  const evilIds = [];
  for (const n of evil) {
    const id = (await E.c.post('/api/puppies', { sex: 'female', color: 'Red', litter_id: eLitter, name: n, price: '100' })).data.id;
    evilIds.push(id);
    await img(E.c, `/api/puppies/${id}/photos`);
  }
  await pay(E.c, evilIds);
  await admin.put(`/api/breeds/${add.data.id}`, { name: `=cmd|' /C calc'!A0 ${stamp}` });
  // More views than any earlier run of this suite gave its own puppies, so these are the top three.
  const top = Math.floor(Date.now() / 1000);
  sql(`INSERT INTO puppy_stats (puppy_id, day, views, clicks) VALUES ${evilIds.map((id, i) => `('${id}', '2026-10-05', ${top + i}, 3)`).join(', ')}
       ON CONFLICT (puppy_id, day) DO UPDATE SET views = excluded.views`);
  const rep = (await admin.get('/api/reports')).data;
  const month = new Date().toISOString().slice(0, 7);
  check('P3.7 the report has listings and revenue by month', rep.months.some((m) => m.month === month && m.paid_listings >= 5 && m.revenue_cents > 0 && m.refunded_cents >= 1499), JSON.stringify(rep.months[0]));
  check('P3.7 listings by breed, live, placed and draft counts, and the most viewed puppies', rep.breeds.length > 0 && rep.summary.live > 0 && typeof rep.summary.placed === 'number'
    && rep.summary.draft > 0 && rep.views[0] && evilIds.includes(rep.views[0].id), JSON.stringify(rep.summary));
  const all = [];
  for (const name of ['months', 'breeds', 'summary', 'views']) {
    const res = await fetch(`${ADMIN}/api/reports/${name}.csv`);
    const text = await res.text();
    const rows = parseCsv(text);
    all.push(text);
    check(`P3.7 ${name}.csv downloads as an attachment with a header row`,
      res.status === 200 && /text\/csv/.test(res.headers.get('content-type')) && /attachment; filename="puppy-connection-/.test(res.headers.get('content-disposition') || '') && rows.length >= 2,
      `${res.status} ${res.headers.get('content-type')} ${rows.length}`);
    const risky = rows.flat().filter((c) => /^[=+\-@\t\r]/.test(c));
    check(`P3.7 no cell in ${name}.csv starts a formula`, risky.length === 0, risky.slice(0, 4).join(' | '));
  }
  const views = parseCsv(all[3]).flat();
  check('P3.7 the dangerous names arrive as text with a leading apostrophe', views.includes("'+SUM(1,2)") && views.includes("'-2+3") && views.includes("'@cmd")
    && views.some((c) => c.startsWith("'=HYPERLINK(")) && parseCsv(all[1]).flat().some((c) => c.startsWith("'=cmd|")), views.slice(0, 16).join(' | '));
  check('P3.7 no report carries a sign-in address or a private note', !all.some((t) => t.includes('@breeders.test') || t.includes(secret)));
  check('P3.7 a report that does not exist answers 404', (await admin.get('/api/reports/notes.csv')).status === 404);

  // ---------------------------------------------------------------- sending to the mailing list
  {
    const stamp = Date.now().toString(36);
    check('a send is refused until the mailing address is set, and a short address is refused', (await admin.put('/api/mailing-address', { address: 'nowhere' })).status === 400);
    check('the mailing address saves', (await admin.put('/api/mailing-address', { address: 'PO Box 123\nGoshen, IN 46527' })).status === 200);
    await admin.post('/api/subscribers/import', { csv: `Email\nsend-a-${stamp}@families.test\nsend-b-${stamp}@families.test\nsend-gone-${stamp}@families.test\n` });
    await admin.post('/api/subscribers/import', { csv: `Email 1,Email subscriber status\nsend-contact-${stamp}@families.test,Never subscribed\n` });
    const gone = sql(`SELECT unsub_token FROM subscribers WHERE email = 'send-gone-${stamp}@families.test'`)[0].unsub_token;
    await fetch(`${PORTAL}/unsubscribe?t=${gone}`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: 'List-Unsubscribe=One-Click' });
    let r = await admin.post('/api/campaigns', { subject: `Launch ${stamp}`, body: 'Puppy Connection has a new home.\n\nCome and see the puppies.' });
    const cid = r.data.id;
    check('an owner saves a draft email', r.status === 201 && !!cid);
    r = await admin.post(`/api/campaigns/${cid}/test`, {});
    const test = (await mailTo('amber@puppyconnection.test')).find((m) => m.subject === `[Test] Launch ${stamp}`);
    check('a test copy goes to the owner, with the address and an unsubscribe link at the foot', r.status === 200 && !!test && test.body.includes('PO Box 123') && /unsubscribe\?t=/.test(test.body), JSON.stringify(test || {}).slice(0, 200));
    const list = (await admin.get('/api/campaigns')).data;
    check('sending asks for the number of people and refuses a wrong one', (await admin.post(`/api/campaigns/${cid}/send`, { confirm_count: list.subscribed + 1 })).status === 400);
    r = await admin.post(`/api/campaigns/${cid}/send`, { confirm_count: list.subscribed });
    check('the send starts for everyone subscribed', r.status === 200 && r.data.total === list.subscribed, JSON.stringify(r.data));
    let state;
    for (let i = 0; i < 20; i += 1) { state = sql(`SELECT status, sent_count, total FROM campaigns WHERE id = '${cid}'`)[0]; if (state.status === 'sent' || state.sent_count >= Math.min(400, state.total)) break; await sleep(500); }
    check('the first batches go out at once', state.sent_count > 0, JSON.stringify(state));
    const got = await mailTo(`send-a-${stamp}@families.test`);
    check('each subscriber gets the email with their own unsubscribe link', got.some((m) => m.subject === `Launch ${stamp}` && m.body.includes(`unsubscribe?t=${sql(`SELECT unsub_token FROM subscribers WHERE email = 'send-a-${stamp}@families.test'`)[0].unsub_token}`)));
    check('someone who unsubscribed gets nothing', (await mailTo(`send-gone-${stamp}@families.test`)).every((m) => m.subject !== `Launch ${stamp}`));
    check('a contact who never subscribed gets nothing', (await mailTo(`send-contact-${stamp}@families.test`)).every((m) => m.subject !== `Launch ${stamp}`)
      && !sql(`SELECT 1 FROM campaign_sends cs JOIN subscribers s ON s.id = cs.subscriber_id WHERE cs.campaign_id = '${cid}' AND s.status = 'contact'`).length);
    check('a sent email can no longer be changed or sent again', (await admin.put(`/api/campaigns/${cid}`, { subject: 'x', body: 'y' })).status === 400 && (await admin.post(`/api/campaigns/${cid}/send`, { confirm_count: list.subscribed })).status === 400);

    // Launch workplan C5. A send to all contacts, with the count shown before sending.
    const counts = sql("SELECT SUM(status = 'subscribed') AS s, SUM(status IN ('subscribed','contact')) AS a FROM subscribers")[0];
    check('the send screen shows a count for subscribers and for all contacts', list.audiences && list.audiences.subscribers === counts.s && list.audiences.all === counts.a, JSON.stringify(list.audiences));
    r = await admin.post('/api/campaigns', { subject: `Announcement ${stamp}`, body: 'The new site is open.' });
    const aid = r.data.id;
    check('a send to all contacts refuses the subscriber count', (await admin.post(`/api/campaigns/${aid}/send`, { audience: 'all', confirm_count: list.audiences.subscribers })).status === 400);
    check('an unknown audience is refused', (await admin.post(`/api/campaigns/${aid}/send`, { audience: 'everyone', confirm_count: list.audiences.all })).status === 400);
    r = await admin.post(`/api/campaigns/${aid}/send`, { audience: 'all', confirm_count: list.audiences.all });
    check('the send to all contacts starts for every contact who has not unsubscribed', r.status === 200 && r.data.total === list.audiences.all, JSON.stringify(r.data));
    for (let i = 0; i < 20; i += 1) { state = sql(`SELECT status, sent_count, total FROM campaigns WHERE id = '${aid}'`)[0]; if (state.status === 'sent' || state.sent_count >= Math.min(400, state.total)) break; await sleep(500); }
    const ctoken = sql(`SELECT unsub_token FROM subscribers WHERE email = 'send-contact-${stamp}@families.test'`)[0].unsub_token;
    check('a never-subscribed contact gets the announcement with their own unsubscribe link', (await mailTo(`send-contact-${stamp}@families.test`)).some((m) => m.subject === `Announcement ${stamp}` && m.body.includes(`unsubscribe?t=${ctoken}`)));
    check('the subscriber gets it too', (await mailTo(`send-a-${stamp}@families.test`)).some((m) => m.subject === `Announcement ${stamp}`));
    check('the unsubscribed address gets nothing from a send to all contacts', (await mailTo(`send-gone-${stamp}@families.test`)).every((m) => m.subject !== `Announcement ${stamp}`)
      && !sql(`SELECT 1 FROM campaign_sends cs JOIN subscribers s ON s.id = cs.subscriber_id WHERE cs.campaign_id = '${aid}' AND s.status = 'unsubscribed' AND cs.status = 'sent'`).length);
    check('the campaign records that it went to all contacts', sql(`SELECT audience FROM campaigns WHERE id = '${aid}'`)[0].audience === 'all');

    // A send to selected people (Alex, 2026-11-05). Only the ticked people who have not unsubscribed get it.
    const sid = (await admin.post('/api/campaigns', { subject: `Picked ${stamp}`, body: 'Just for you.' })).data.id;
    const idOf = (e) => sql(`SELECT id FROM subscribers WHERE email = '${e}'`)[0].id;
    const pa = idOf(`send-a-${stamp}@families.test`), pc = idOf(`send-contact-${stamp}@families.test`), pg = idOf(`send-gone-${stamp}@families.test`);
    r = await admin.put(`/api/campaigns/${sid}/picks`, { add: [pa, pc, pg] });
    check('ticking three people, one unsubscribed, counts two', r.status === 200 && r.data.selected === 2, JSON.stringify(r.data));
    const drafts = (await admin.get('/api/campaigns')).data.campaigns.filter((x) => x.id === sid)[0];
    check('the draft lists its ticked people and the selected count', drafts.picked.length === 2 && drafts.audiences.selected === 2 && !drafts.picked.includes(pg));
    check('a selected send refuses a count other than the ticked people', (await admin.post(`/api/campaigns/${sid}/send`, { audience: 'selected', confirm_count: 3 })).status === 400);
    r = await admin.put(`/api/campaigns/${sid}/picks`, { remove: [pc] });
    check('unticking someone takes them off', r.data.selected === 1);
    r = await admin.post(`/api/campaigns/${sid}/send`, { audience: 'selected', confirm_count: 1 });
    check('the selected send starts for the ticked person only', r.status === 200 && r.data.total === 1, JSON.stringify(r.data));
    for (let i = 0; i < 20; i += 1) { state = sql(`SELECT status FROM campaigns WHERE id = '${sid}'`)[0]; if (state.status === 'sent') break; await sleep(500); }
    check('the ticked person gets it and nobody else on the list does', (await mailTo(`send-a-${stamp}@families.test`)).some((m) => m.subject === `Picked ${stamp}`)
      && (await mailTo(`send-contact-${stamp}@families.test`)).every((m) => m.subject !== `Picked ${stamp}`) && (await mailTo(`send-gone-${stamp}@families.test`)).every((m) => m.subject !== `Picked ${stamp}`));
    check('the campaign records that it went to selected people', sql(`SELECT audience FROM campaigns WHERE id = '${sid}'`)[0].audience === 'selected');
    check('a sent email cannot have people ticked', (await admin.put(`/api/campaigns/${sid}/picks`, { add: [pc] })).status === 400);
  }

  // ---------------------------------------------------------------- the list email editor (Alex, 2026-11-05)
  {
    const stamp = Date.now().toString(36);
    let r = await admin.req('POST', '/api/email-pictures', JPG, { headers: { 'content-type': 'image/jpeg' } });
    const pic = r.data;
    check('an owner adds a picture for an email, and gets its full address on the portal', r.status === 201 && /^[0-9A-Z]{26}$/.test(pic.id || '') && pic.url === `${PORTAL}/email-image/${pic.id}`, JSON.stringify(r.data));
    const served = await fetch(pic.url);
    const bytes = new Uint8Array(await served.arrayBuffer());
    check('the portal serves the picture to anyone, as a JPEG cached for a year', served.status === 200 && served.headers.get('content-type') === 'image/jpeg'
      && /max-age=31536000/.test(served.headers.get('cache-control') || '') && bytes.length > 1000, `${served.status} ${served.headers.get('content-type')} ${served.headers.get('cache-control')}`);
    check('the stored picture has no GPS metadata', !Buffer.from(bytes).includes(Buffer.from('GPS')));
    check('a picture that does not exist answers 404', (await fetch(`${PORTAL}/email-image/01JZZZZZZZZZZZZZZZZZZZZZZZ`)).status === 404);
    const webp = new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x1a, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x4c, 0x0d, 0, 0, 0, 0x2f, 0, 0, 0, 0x10, 0x07, 0x10, 0x11, 0x11, 0x88, 0x88, 0xfe, 0x07, 0]);
    check('a WebP picture is refused, because Outlook cannot show it', (await admin.req('POST', '/api/email-pictures', webp, { headers: { 'content-type': 'image/webp' } })).status === 400);
    check('a file that is not a picture is refused', (await admin.req('POST', '/api/email-pictures', new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]), { headers: { 'content-type': 'image/jpeg' } })).status === 400);
    const page = await fetch(`${ADMIN}/`, { headers: { accept: 'text/html' } });
    check('the admin page lets the preview load pictures from the portal', (page.headers.get('content-security-policy') || '').includes(`img-src 'self' ${new URL(PORTAL).origin}`), page.headers.get('content-security-policy'));

    const body = `Hi {first name}, we have news.\n\n{picture ${pic.id}: Two puppies on a blanket}\n\nCome and see them.`;
    r = await admin.post('/api/campaign-preview', { subject: `For {first name} ${stamp}`, body, name: 'jordan lee' });
    check('the preview fills in the sample first name in the subject and the greeting', r.status === 200 && r.data.subject === `For Jordan ${stamp}` && r.data.html.includes('Hi Jordan, we have news.'), JSON.stringify(r.data).slice(0, 200));
    check('the preview shows the picture at its portal address with its alt text', r.data.html.includes(`src="${pic.url}"`) && r.data.html.includes('alt="Two puppies on a blanket"'));
    check('the preview text part names the picture and keeps the unsubscribe link', r.data.text.includes('[Picture: Two puppies on a blanket]') && /unsubscribe\?t=/.test(r.data.text));
    r = await admin.post('/api/campaign-preview', { subject: 'x', body, name: '' });
    check('with no name stored the preview says "there"', r.data.html.includes('Hi there, we have news.'));
    r = await admin.post('/api/campaign-preview', { subject: 'x', body: 'Dear {last name}' });
    check('the preview reports a field it cannot fill in', JSON.stringify(r.data.unknown) === '["{last name}"]');

    r = await admin.post('/api/campaigns', { subject: `Pictures ${stamp}`, body });
    const pid = r.data.id;
    r = await admin.post(`/api/campaigns/${pid}/test`, {});
    const test = (await mailTo('amber@puppyconnection.test')).find((m) => m.subject === `[Test] Pictures ${stamp}`);
    const opName = sql("SELECT name FROM people WHERE email = 'amber@puppyconnection.test'")[0].name.split(/\s+/)[0];
    check('a test copy greets the owner by their own first name and names the picture', r.status === 200 && !!test && test.body.includes(`Hi ${opName}, we have news.`) && test.body.includes('[Picture: Two puppies on a blanket]'), JSON.stringify(test || {}).slice(0, 200));
    await admin.put(`/api/campaigns/${pid}`, { subject: `Pictures ${stamp}`, body: 'Dear {last name}, hello.' });
    r = await admin.post(`/api/campaigns/${pid}/test`, {});
    check('a test is refused while the email has a field it cannot fill in', r.status === 400 && /\{last name\}/.test(r.data.error || ''), JSON.stringify(r.data));
    check('a send is refused for the same reason', (await admin.post(`/api/campaigns/${pid}/send`, { confirm_count: 1 })).status === 400);
    await admin.put(`/api/campaigns/${pid}`, { subject: `Pictures ${stamp}`, body: '{picture 01JYYYYYYYYYYYYYYYYYYYYYYY: Gone}\n\nHello.' });
    r = await admin.post(`/api/campaigns/${pid}/test`, {});
    check('a test is refused while a picture it names is missing', r.status === 400 && /picture/i.test(r.data.error || ''), JSON.stringify(r.data));
    await admin.req('DELETE', `/api/campaigns/${pid}`);
  }

  // ---------------------------------------------------------------- people and staff
  {
    const stamp = Date.now().toString(36);
    const staffEmail = `staff-${stamp}@puppyconnection.test`;
    let r = await admin.post('/api/people', { name: 'Test Staff', email: staffEmail, role: 'staff' });
    check('an owner adds a staff sign-in', r.status === 200 && r.data.some((x) => x.email === staffEmail && x.role === 'staff'));
    check('an owner cannot remove themselves', (await admin.req('DELETE', `/api/people/${encodeURIComponent('amber@puppyconnection.test')}`)).status === 400);
    check('a staff sign-in is removed by an owner', (await admin.req('DELETE', `/api/people/${encodeURIComponent(staffEmail)}`)).status === 200);
    // Act as staff: the local admin signs in as amber@puppyconnection.test, so make that person staff for a moment.
    const owners = sql("SELECT email FROM people WHERE role = 'owner'").map((x) => x.email);
    sql("UPDATE people SET role = 'staff' WHERE email = 'amber@puppyconnection.test'");
    try {
      const who = (await admin.get('/api/whoami')).data;
      check('whoami says the role, so the menu can hide what staff cannot use', who.role === 'staff');
      const blocked = [['GET', '/api/campaigns'], ['GET', '/api/subscribers'], ['GET', '/api/people'], ['GET', '/api/settings'], ['GET', '/api/reports'], ['POST', '/api/breeds'], ['PUT', '/api/terms/draft'], ['POST', `/api/breeders/${owners.length ? 'x' : 'x'}/approve`], ['GET', '/api/email-log']];
      const codes = [];
      for (const [m, path] of blocked) codes.push((await admin.req(m, path, m === 'GET' ? undefined : {})).status);
      check('staff are refused money, approvals, settings, breeds, terms, the mailing list, the email log and sign-ins', codes.every((c) => c === 403), codes.join(','));
      const listing = (await admin.get('/api/listings')).data;
      check('staff can read listings and breeders', Array.isArray(listing.rows || listing) && (await admin.get('/api/breeders')).status === 200);
      const pupId = sql("SELECT p.id FROM puppies p WHERE p.publication_state != 'archived' AND (SELECT COUNT(*) FROM photos ph WHERE ph.puppy_id = p.id) BETWEEN 1 AND 10 LIMIT 1")[0].id;
      r = await admin.req('POST', `/api/puppies/${pupId}/photos`, JPG, { headers: { 'content-type': 'image/jpeg' } });
      check('staff add a photo to a puppy for its breeder, with location data removed', r.status === 201 && !!r.data.id, JSON.stringify(r.data));
      // Alex, 2026-11-10. A photo staff add waits for the same quality check as the breeder's own.
      check('a photo staff add waits for the quality check', sql(`SELECT quality FROM photos WHERE id = '${r.data.id}'`)[0].quality === 'pending');
      const passed = await admin.post(`/api/photos/${r.data.id}/check`, {});
      check('staff run the check and a photo that passes goes on the listing', passed.status === 200 && passed.data.quality === 'pass' &&
        sql(`SELECT quality FROM photos WHERE id = '${r.data.id}'`)[0].quality === 'pass', JSON.stringify(passed.data));
      const bad = await admin.req('POST', `/api/puppies/${pupId}/photos`, JPG, { headers: { 'content-type': 'image/jpeg' } });
      const sent = await admin.req('POST', `/api/photos/${bad.data.id}/check`, {}, { headers: { 'x-sim-photo-check': 'blurry' } });
      const listed = (await admin.get(`/api/puppies/${pupId}/photos`)).data.find((x) => x.id === bad.data.id);
      check('a photo staff add that the check sends back stays off the site, and the list says why',
        sent.data.quality === 'sent_back' && /blurred/.test(sent.data.messages.join(' ')) && listed.quality === 'sent_back' && /blurred/.test(listed.messages.join(' ')) &&
        sql(`SELECT actor_type FROM audit_log WHERE action = 'photo.sent_back' AND after_json LIKE '%${bad.data.id}%'`).some((x) => x.actor_type === 'operator'), JSON.stringify(sent.data));
      // Alex, 2026-11-20. Staff can put a photo the check sent back on the listing anyway.
      const used = await admin.post(`/api/photos/${bad.data.id}/use`, {});
      check('staff use a sent-back photo anyway, it goes on the listing and the audit log says so',
        used.status === 200 && sql(`SELECT quality FROM photos WHERE id = '${bad.data.id}'`)[0].quality === 'pass' &&
        sql(`SELECT actor_type FROM audit_log WHERE action = 'photo.override' AND after_json LIKE '%${bad.data.id}%'`).some((x) => x.actor_type === 'operator'), JSON.stringify(used.data));
      check('a photo already on the listing cannot be used anyway again', (await admin.post(`/api/photos/${bad.data.id}/use`, {})).status === 400);
      await admin.req('DELETE', `/api/photos/${bad.data.id}`);
      const photos = (await admin.get(`/api/puppies/${pupId}/photos`)).data;
      const ids = photos.map((x) => x.id);
      const order = [...ids].reverse();
      check('staff reorder the photos', (await admin.put(`/api/puppies/${pupId}/photo-order`, { ids: order })).status === 200 && (await admin.get(`/api/puppies/${pupId}/photos`)).data[0].id === order[0]);
      // Tap the face (Alex, 2026-11-04). Staff set the point, a bad point is refused, and the photo list carries it.
      check('staff set a photo’s face point', (await admin.put(`/api/photos/${r.data.id}/focus`, { fx: 0.62, fy: 0.3, w: 1600, h: 1067 })).status === 200 &&
        (await admin.get(`/api/puppies/${pupId}/photos`)).data.some((x) => x.id === r.data.id && x.focus_x === 0.62 && x.focus_y === 0.3));
      check('a face point outside the photo is refused', (await admin.put(`/api/photos/${r.data.id}/focus`, { fx: 1.4, fy: 0.3 })).status === 400);
      check('staff remove a photo', (await admin.req('DELETE', `/api/photos/${r.data.id}`)).status === 200 && !(await admin.get(`/api/puppies/${pupId}/photos`)).data.some((x) => x.id === r.data.id));
      await admin.put(`/api/puppies/${pupId}/photo-order`, { ids: ids.filter((x) => x !== r.data.id) });
      // Alex, 2026-11-10. Staff add a mom photo through the parent check and set her face.
      const momId = `staff-mom-${stamp}`;
      const pupBreeder = sql(`SELECT breeder_id FROM puppies WHERE id = '${pupId}'`)[0].breeder_id;
      sql(`INSERT INTO parent_dogs (id, breeder_id, sex, name, created_at, updated_at) VALUES ('${momId}', '${pupBreeder}', 'female', 'Staff test mom', '2026-11-10T00:00:00Z', '2026-11-10T00:00:00Z')`);
      try {
        const sent = await admin.req('POST', `/api/parents/${momId}/photo`, BIG, { headers: { 'content-type': 'image/jpeg', 'x-sim-photo-check': 'watermark' } });
        check('staff are told why a mom photo the check sends back was not added', sent.status === 422 && /watermark/.test(sent.data.error) &&
          Array.isArray(sent.data.photo_check), JSON.stringify(sent.data));
        // Alex, 2026-11-20. Staff can add it anyway, and the audit row says the check was overridden.
        const over = await admin.req('POST', `/api/parents/${momId}/photo?override=1`, BIG, { headers: { 'content-type': 'image/jpeg', 'x-sim-photo-check': 'watermark' } });
        check('staff add a mom photo anyway when the check refuses it, and the audit log says so', over.status === 201 &&
          sql(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'parent.photo' AND entity_id = '${momId}' AND after_json LIKE '%overridden%'`)[0].n === 1, JSON.stringify(over.data));
        const up = await admin.req('POST', `/api/parents/${momId}/photo`, BIG, { headers: { 'content-type': 'image/jpeg' } });
        check('staff add a mom photo that passes', up.status === 201, JSON.stringify(up.data));
        const fr = await admin.put(`/api/parents/${momId}/photo/focus`, { fx: 0.4, fy: 0.2 });
        const mrow = sql(`SELECT focus_x, focus_y, photo_width FROM parent_dogs WHERE id = '${momId}'`)[0];
        check('staff set the mom photo’s face point', fr.status === 200 && mrow.focus_x === 0.4 && mrow.focus_y === 0.2 && mrow.photo_width === 1200, JSON.stringify(mrow));
        check('the breeder drawer sends the mom with her point, for Face', ((await admin.get(`/api/breeders/${pupBreeder}`)).data.parents || []).some((x) => x.id === momId && x.focus_x === 0.4));
      } finally {
        sql(`DELETE FROM parent_dogs WHERE id = '${momId}'`);
      }
    } finally {
      sql("UPDATE people SET role = 'owner' WHERE email = 'amber@puppyconnection.test'");
    }
    check('the owner role is back', (await admin.get('/api/whoami')).data.role === 'owner');
    check('an owner still reads the email log (staff are refused it, Alex 2026-10-24)', (await admin.get('/api/email-log')).status === 200);
  }

  // ---------------------------------------------------------------- listing without payment (Alex, 2026-11-07)
  {
    const L = await breeder('lwp', true);
    const one = await listedPuppy(L, 'Pepper');
    const two = (await L.c.post('/api/puppies', { sex: 'female', color: 'Red', litter_id: one.litter, name: 'Nutmeg', price: '1500' })).data.id;
    await img(L.c, `/api/puppies/${two}/photos`);
    const lit2 = await listedPuppy(L, 'Ginger');
    const three = (await L.c.post('/api/puppies', { sex: 'female', color: 'Red', litter_id: lit2.litter, name: 'Clove', price: '1500' })).data.id;
    await img(L.c, `/api/puppies/${three}/photos`);
    const row = (id) => sql(`SELECT payment_state, comp_basis, publication_state FROM puppies WHERE id = '${id}'`)[0];

    check('List free refuses a basis that is neither package nor free', (await admin.post(`/api/puppies/${one.id}/comp`, { basis: 'monthly' })).status === 400);
    let r = await admin.post(`/api/puppies/${one.id}/comp`, { basis: 'package' });
    const x = row(one.id);
    check('an owner lists a puppy under the listing package', r.status === 200 && x.payment_state === 'comped' && x.comp_basis === 'package' && x.publication_state === 'published', JSON.stringify([r.status, x]));
    const au = sql(`SELECT after_json FROM audit_log WHERE action = 'puppy.comp' AND entity_id = '${one.id}' ORDER BY at DESC LIMIT 1`)[0];
    check('the audit row records the basis', JSON.parse(au.after_json).basis === 'package');
    check('List free with no basis stays free, as before', (await admin.post(`/api/puppies/${two}/comp`, {})).status === 200 && row(two).comp_basis === 'free');
    check('a litter with nothing left to list is refused', (await admin.post(`/api/litters/${one.litter}/comp`, { basis: 'free' })).status === 400);

    // Staff (Hope) may list one puppy or a whole litter.
    sql("UPDATE people SET role = 'staff' WHERE email = 'amber@puppyconnection.test'");
    try {
      r = await admin.post(`/api/litters/${lit2.litter}/comp`, { basis: 'free' });
      check('staff list a whole litter free', r.status === 200 && r.data.listed === 2 && row(lit2.id).comp_basis === 'free' && row(three).payment_state === 'comped', JSON.stringify(r.data));
    } finally {
      sql("UPDATE people SET role = 'owner' WHERE email = 'amber@puppyconnection.test'");
    }

    const rep = (await admin.get('/api/reports')).data;
    const mon = rep.months.find((m) => m.month === new Date().toISOString().slice(0, 7));
    check('Reports counts package listings apart from comped ones', mon && mon.package_listings >= 1 && mon.comped_listings >= 3, JSON.stringify(mon));
    const csv = await admin.get('/api/reports/months.csv');
    check('the monthly CSV has a listing package column', /Listing package listings/.test(typeof csv.data === 'string' ? csv.data : ''));

    // The portal. Only an operator's Manage as session lists without payment.
    const M = await breeder('lwpm', true);
    const m1 = await listedPuppy(M, 'Saffron');
    const m2 = (await M.c.post('/api/puppies', { sex: 'female', color: 'Red', litter_id: m1.litter, name: 'Sage', price: '1500' })).data.id;
    await img(M.c, `/api/puppies/${m2}/photos`);
    const m3 = await listedPuppy(M, 'Thyme');
    check("the breeder's own session cannot list without payment", (await M.c.post('/api/listings/comp', { puppy_ids: [m1.id], basis: 'free' })).status === 403
      && (await M.c.post('/api/listings/comp', { litter_id: m1.litter, basis: 'package' })).status === 403 && row(m1.id).payment_state === 'unpaid');
    await M.c.put('/api/account/access', { on: true });
    const mint = await admin.post(`/api/breeders/${M.id}/manage`, {});
    const op = new Client(PORTAL);
    await op.get(new URL(mint.data.url).pathname + new URL(mint.data.url).search);
    check('an operator session opens on the kennel', !!(await op.get('/api/me')).data.operator);
    check("the operator cannot list another kennel's puppy", (await op.post('/api/listings/comp', { puppy_ids: [b1.id], basis: 'free' })).status === 404);
    r = await op.post('/api/listings/comp', { litter_id: m1.litter, basis: 'package' });
    check('the operator lists a litter under the package through Manage as', r.status === 200 && r.data.listed === 2 && row(m1.id).comp_basis === 'package' && row(m2).comp_basis === 'package', JSON.stringify(r.data));
    r = await op.post('/api/listings/comp', { puppy_ids: [m3.id], basis: 'free' });
    check('the operator lists one puppy free through Manage as', r.status === 200 && row(m3.id).comp_basis === 'free' && row(m3.id).publication_state === 'published');
    const opAudit = sql(`SELECT actor_type, actor FROM audit_log WHERE action = 'puppy.comp' AND entity_id = '${m3.id}'`)[0];
    check('the audit row names the operator', opAudit.actor_type === 'operator' && opAudit.actor === 'amber@puppyconnection.test', JSON.stringify(opAudit));
    // A puppy of its own, because a1 is refunded and b1 disputed earlier in this suite.
    const paidPup = await listedPuppy(L, 'Rosemary');
    await pay(L.c, [paidPup.id]);
    check('a paid puppy listed again stays paid', row(paidPup.id).payment_state === 'paid' && (await admin.post(`/api/puppies/${paidPup.id}/comp`, { basis: 'package' })).status === 200
      && row(paidPup.id).payment_state === 'paid' && row(paidPup.id).comp_basis === null, JSON.stringify(row(paidPup.id)));
  }

  // ---------------------------------------------------------------- put the placeholder terms back
  await admin.put('/api/terms/draft', { body: TERMS_PLACEHOLDER });
  const back = await admin.post('/api/terms/publish', {});
  const tp = await (await fetch(`${PORTAL}/terms`)).text();
  check('P3.4 publishing the placeholder again puts the marked draft back on /terms', back.status === 200 && /Draft, waiting on Amber's own words/.test(tp) && /REPLACE THIS:<\/b> the listing terms/.test(tp));
  // The draft the suite started from (Amber's terms since migration 0058) goes back too.
  await admin.put('/api/terms/draft', { body: t0.draft.body });
  check('P3.4 the starting draft is back', (await admin.get('/api/terms')).data.draft.body === t0.draft.body.trim());
}

await operatorOnly();
// PART1_ONLY=1 runs only the operator-only check, which needs no server (used by the break test).
if (!process.env.PART1_ONLY) await features();
console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
