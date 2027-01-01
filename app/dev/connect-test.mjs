// Stripe Connect for breeders (docs/stripe-connect-plan.md, lib/connect.js), against the running
// local Workers with the practice Stripe (PAYMENTS_MODE=sim).
//
//   node app/dev/connect-test.mjs
//
// Needs pc-portal on 8787 and pc-admin on 8788 on current code, started from app/.state after
// node app/dev/setup.mjs --reset. Each run signs up its own breeders.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Client, usePasswordLink, mailLink } from './e2e.mjs';
import { build } from '../build/generate.mjs';
import { fetchData } from '../build/fetch-data.mjs';
import { priceParts } from '../lib/connect.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const APP = path.resolve(HERE, '..');
const WRANGLER = process.env.WRANGLER_JS || path.resolve(APP, '../../teapup-website-repo/admin/node_modules/wrangler/bin/wrangler.js');
const PORTAL = process.env.PORTAL || 'http://localhost:8787';
const ADMIN = process.env.ADMIN || 'http://localhost:8788';
const JPG = new Uint8Array(fs.readFileSync(path.join(HERE, 'fixtures/gps-test.jpg')));
const FORM = (o) => [new URLSearchParams(o), { headers: { 'content-type': 'application/x-www-form-urlencoded' } }];

let fails = 0, passes = 0;
function check(label, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail ? `\n      ${detail}` : ''}`);
  if (ok) passes += 1; else fails += 1;
}
function sql(command) {
  const out = execFileSync(process.execPath, [WRANGLER, 'd1', 'execute', 'puppyconnection', '--local', '--persist-to', path.join(APP, '.state'),
    '--config', path.join(APP, 'portal/wrangler.jsonc'), '--json', '--command', command], { cwd: APP, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
}
const path_ = (loc) => { const u = new URL(loc, PORTAL); return u.pathname + u.search; };
// A payment button answers with a page that moves on to the payment page, never a redirect,
// because the pages allow a form to go only to this site and a browser drops a redirect elsewhere.
const hop = (r) => { const m = r.status === 200 && /<meta http-equiv="refresh" content="0;url=([^"]+)"><\/head>/.exec(String(r.data)); return m ? path_(m[1].replace(/&amp;/g, '&')) : null; };
const admin = new Client(ADMIN);

async function breeder(tag) {
  const stamp = `${tag}-${Date.now().toString(36)}`;
  const email = `connect-${stamp}@breeders.test`;
  const c = new Client(PORTAL);
  await c.post('/auth/signup', { email, business_name: `Connect Kennel ${stamp}` });
  await usePasswordLink(c, await mailLink(email));
  const me = (await c.get('/api/me')).data;
  await c.put('/api/profile', { version: me.profile.version, business_name: `Connect Kennel ${stamp}`, public_phone: '555-0103', city: 'Goshen', state: 'IN' });
  await c.post('/api/profile/submit', { accept_terms: true, confirm_seller: true, reference: { name: 'Dr. Sam Example', role: 'vet', contact: '(260) 555-0199' } });
  await admin.post(`/api/breeders/${me.id}/approve`, {});
  return { c, id: me.id, email, name: `Connect Kennel ${stamp}` };
}

/** A puppy with a photo, listed through the practice checkout. */
async function listedPuppy(c, litter, name, extra = {}) {
  const id = (await c.post('/api/puppies', { color: 'Red', litter_id: litter, name, price: 1500, sex: 'female', ...extra })).data.id;
  await c.req('POST', `/api/puppies/${id}/photos`, JPG, { headers: { 'content-type': 'image/jpeg' } });
  const co = (await c.post('/api/checkouts', { puppy_ids: [id] })).data;
  const r = await c.req('POST', `${new URL(co.url).pathname}/pay`, ...FORM({ webhook: '1' }));
  await c.get(path_(r.location));
  return id;
}
const slugOf = (id) => sql(`SELECT slug FROM puppies WHERE id = '${id}'`)[0].slug;
const availability = (id) => sql(`SELECT availability FROM puppies WHERE id = '${id}'`)[0].availability;

async function exported() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pc-connect-'));
  await fetchData(`${PORTAL}/data/export.json`, tmp);
  const out = path.join(tmp, 'out');
  // No topic pages: the local seed lacks breeds the live topics name, and they are not what this tests.
  fs.mkdirSync(path.join(tmp, 'no-topics'));
  build({ dataDir: tmp, out, guides: path.join(APP, 'dev/fixtures/guides'), topics: path.join(tmp, 'no-topics') });
  const puppies = JSON.parse(fs.readFileSync(path.join(tmp, 'data', 'puppies.json'), 'utf8'));
  return { puppies, page: (slug) => fs.readFileSync(path.join(out, `puppy-${slug}.html`), 'utf8') };
}

/** A family pays (or starts paying) a deposit or the full price. Returns the practice checkout path, or the refusal. */
async function familyStart(slug, kind = 'deposit') {
  const f = new Client(PORTAL);
  const r = await f.req('POST', `/reserve/${slug}`, ...FORM({ kind }));
  return { f, r, checkout: hop(r) };
}

// ---------------------------------------------------------------- card fee and tax arithmetic
// The Teapup figures on a $2,000 puppy with a $667 deposit, 3% fee and 7% tax (2026-11-27).
{
  const cfg = { card_fee: 1, tax_bp: 700 };
  const full = priceParts('full', { price: 200000 }, cfg, 'Abel');
  const dep = priceParts('deposit', { price: 200000, deposit: 66700 }, cfg, 'Abel');
  const bal = priceParts('balance', { price: 200000, paid: { base: dep.base, fee: dep.fee } }, cfg, 'Abel');
  check('in full is $2,000 + $60.00 fee + $144.20 tax = $2,204.20', full.fee === 6000 && full.tax === 14420 && full.total === 220420, JSON.stringify(full));
  check('a deposit carries the fee and no tax, $687.01', dep.fee === 2001 && dep.tax === 0 && dep.total === 68701, JSON.stringify(dep));
  check('the balance after the deposit is $1,517.19, so both paths total the same', bal.total === 151719 && dep.total + bal.total === full.total, JSON.stringify(bal));
  check('Stripe gets one line per part, named plainly', full.lines.map((l) => l.name).join('|') === 'Full price for Abel|Credit card fee (3%)|Sales tax (7%)', JSON.stringify(full.lines));
  const plain = priceParts('full', { price: 150000 }, { card_fee: 0, tax_bp: 0 }, 'Hazel');
  check('with no fee and no tax the price is the whole payment', plain.total === 150000 && plain.lines.length === 1);
}

// ---------------------------------------------------------------- linking an existing account
const A = await breeder('link');
let s = (await A.c.get('/api/stripe-connect')).data;
check('the card shows for the main contact with no account yet', s.mode === 'sim' && s.account === null && s.can_manage === true, JSON.stringify(s));
let r = await A.c.req('POST', '/api/stripe-connect/link', {}, { headers: { origin: 'https://evil.example' } });
check('a cross-site link request is refused', r.status === 403, r.status);
r = await A.c.post('/api/stripe-connect/link', {});
check('Link my Stripe account opens the Stripe sign-in', r.status === 200 && /\/sim\/connect\/oauth\?state=/.test(r.data.url), JSON.stringify(r.data));
const state = new URL(r.data.url).searchParams.get('state');
r = await A.c.req('POST', '/sim/connect/oauth', ...FORM({ state, do: 'deny' }));
r = await A.c.get(path_(r.location));
check('canceling on Stripe links nothing and says so', /stripe_error=/.test(r.location) && (await A.c.get('/api/stripe-connect')).data.account === null, r.location);
r = await A.c.post('/api/stripe-connect/link', {});
const state2 = new URL(r.data.url).searchParams.get('state');
r = await A.c.req('POST', '/sim/connect/oauth', ...FORM({ state: state2, do: 'link' }));
const back = path_(r.location);
r = await A.c.get(back);
check('Stripe sends the breeder back and the account is linked', r.location === '/#/account?stripe=linked', r.location);
s = (await A.c.get('/api/stripe-connect')).data;
check('the card shows the linked account as ready', s.account && s.account.how === 'linked' && s.account.ready === true && s.account.ending.length === 4, JSON.stringify(s));
r = await A.c.get(back);
check('the same return link cannot be used twice', /stripe_error=/.test(r.location), r.location);
r = await A.c.post('/api/stripe-connect/new', {});
check('a kennel with a linked account cannot set up a second one', r.status === 400, JSON.stringify(r.data));
check('the link is in the audit log', sql(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'stripe.link' AND entity_id = '${A.id}'`)[0].n === 1);
r = await A.c.post('/api/stripe-connect/settings', { card_fee: true, tax_percent: '22' });
check('a sales tax over 15 percent is refused', r.status === 400, r.status);
r = await A.c.post('/api/stripe-connect/settings', { card_fee: true, tax_percent: '7' });
s = (await A.c.get('/api/stripe-connect')).data;
check('the kennel turns on the 3% card fee and 7% sales tax', r.status === 200 && s.pay.card_fee === 1 && s.pay.tax_bp === 700, JSON.stringify(s.pay));

// ---------------------------------------------------------------- the Reserve button
const litter = (await A.c.post('/api/litters', { breed_id: 'breed-havanese', born_on: '2026-11-01' })).data.id;
const p1 = await listedPuppy(A.c, litter, 'Juniper', { deposit: 300 });
const p2 = await listedPuppy(A.c, litter, 'Clover', { deposit: 250 });
const p3 = await listedPuppy(A.c, litter, 'Hazel');
const B = await breeder('none');
const litterB = (await B.c.post('/api/litters', { breed_id: 'breed-havanese', born_on: '2026-11-01' })).data.id;
const pb = await listedPuppy(B.c, litterB, 'Maple', { deposit: 300 });
const [s1, s2, s3, sb] = [p1, p2, p3, pb].map(slugOf);
let site = await exported();
const rec = (slug) => site.puppies.find((p) => p.slug === slug);
check('a puppy with a deposit, from a kennel taking deposits, links to its Reserve page', rec(s1) && rec(s1).reserve === `${PORTAL}/reserve/${s1}`, JSON.stringify(rec(s1) && rec(s1).reserve));
check('a puppy with a price and no deposit links to its Reserve page for the full price', rec(s3) && rec(s3).reserve === `${PORTAL}/reserve/${s3}`);
check('a kennel without Stripe has no Reserve link', rec(sb) && !('reserve' in rec(sb)));
check('the puppy page shows the Reserve button with no amount', />Reserve Juniper<\/a>/.test(site.page(s1)) && !/Reserve Juniper with/.test(site.page(s1)));
check('the puppy page without Stripe has no Reserve button', !/puppy-reserve/.test(site.page(sb)));
check('a puppy with no deposit shows Reserve without a deposit amount', />Reserve Hazel<\/a>/.test(site.page(s3)));

r = await new Client(PORTAL).get(`/reserve/${s1}`);
check('the Reserve page offers Place a deposit and Pay in full, with no amounts', r.status === 200 && /Place a deposit<\/button>/.test(r.data) && /Pay in full<\/button>/.test(r.data) && !/\$\d/.test(r.data) && /does not hold it/.test(r.data), String(r.data).slice(0, 400));
check('the Reserve page names the 3% credit card fee and the tax before Stripe does', /adds a 3% fee to payments by credit card/.test(r.data) && /Debit and prepaid cards are not taken online/.test(r.data) && /Sales tax is added to a payment in full, and not to a deposit/.test(r.data));
r = await new Client(PORTAL).get(`/reserve/${s3}`);
check('the Reserve page with no deposit offers only Pay in full', /Pay in full<\/button>/.test(r.data) && !/value="deposit"/.test(r.data));
r = await new Client(PORTAL).req('POST', `/reserve/${s3}`, ...FORM({ kind: 'deposit' }));
check('asking for a deposit on a puppy without one is refused', r.status === 400 && /does not take a deposit/.test(r.data), r.status);
r = await new Client(PORTAL).get(`/reserve/${sb}`);
check('the Reserve page for a kennel without Stripe says to contact them', /does not take payments through Puppy Connection/.test(r.data));

// A breeder who takes an application first (migrations/0135, Alex 2026-12-29), even with Stripe connected.
const APPLY = 'https://kennel.test/apply.html?puppy=clover';
sql(`UPDATE puppies SET apply_url = '${APPLY}', breeder_url = 'https://kennel.test/puppy-clover.html', deposit_url = 'https://kennel.test/pay' WHERE id = '${p2}'`);
site = await exported();
const applyPage = site.page(s2);
check('a puppy with an application shows Apply as its main button and the deposit as a fact', applyPage.includes(`<a class="btn btn-primary puppy-out" data-k="apply" href="${APPLY}"`) && />Apply for Clover<\/a>/.test(applyPage) && /Deposit/.test(applyPage) && /\$250/.test(applyPage));
check('the breeder page link is the second button', /<a class="btn btn-ghost puppy-out" data-k="breeder_page"/.test(applyPage));
check('nothing there offers to pay', !('reserve' in rec(s2)) && !/puppy-reserve|data-k="deposit"/.test(applyPage));
r = await new Client(PORTAL).get(`/reserve/${s2}`);
check('its Reserve page sends the family to the application instead', /takes an application on their own website first/.test(r.data) && !/Place a deposit<\/button>/.test(r.data));
r = await new Client(PORTAL).req('POST', `/reserve/${s2}`, ...FORM({ kind: 'deposit' }));
check('and a payment sent straight to it is refused before one is started', /takes an application on their own website first/.test(r.data) && !/Continue to payment/.test(r.data)
  && sql(`SELECT (SELECT COUNT(*) FROM family_payments WHERE puppy_id = '${p2}') + (SELECT COUNT(*) FROM family_holds WHERE puppy_id = '${p2}') AS n`)[0].n === 0, String(r.data).slice(0, 300));
sql(`UPDATE puppies SET apply_url = NULL, breeder_url = NULL, deposit_url = NULL WHERE id = '${p2}'`);
site = await exported();

// ---------------------------------------------------------------- holds, cancel, pay
const fam1 = await familyStart(s1);
check('a family starting a deposit goes to the payment page', fam1.checkout && /^\/sim\/family\/cs_sim_/.test(fam1.checkout), JSON.stringify(fam1.r));
check('the button is answered with a page and a Continue to payment link, never a redirect a browser would drop', fam1.r.status === 200 && !fam1.r.location && />Continue to payment<\/a>/.test(fam1.r.data));
const fam2 = await familyStart(s1);
check('a second family is told another family is paying', fam2.r.status === 409 && /Another family is paying/.test(fam2.r.data), fam2.r.status);
// Amber, 2026-12-17. A family who came back with the browser's back button can start again.
r = await fam1.f.req('POST', `/reserve/${s1}`, ...FORM({ kind: 'deposit' }));
const again = hop(r);
const held = sql(`SELECT f.status, (SELECT COUNT(*) FROM family_holds h WHERE h.payment_id = f.id) AS hold FROM family_payments f WHERE f.puppy_id = '${p1}' ORDER BY f.created_at`);
check('the first family, back from the payment page without paying, can start again', !!again && again !== fam1.checkout && held.map((h) => `${h.status}:${h.hold}`).join() === 'expired:0,open:1', JSON.stringify([r.status, held]));
r = await fam2.f.req('POST', `/reserve/${s1}`, ...FORM({ kind: 'deposit' }));
check('and the second family is still told another family is paying', r.status === 409 && /Another family is paying/.test(r.data), r.status);
fam1.checkout = again;
r = await fam1.f.req('POST', `${fam1.checkout}/cancel`, ...FORM({}));
r = await fam1.f.get(path_(r.location));
check('leaving the payment page takes nothing and frees the puppy', /No payment was taken/.test(r.data) && sql(`SELECT COUNT(*) AS n FROM family_holds WHERE puppy_id = '${p1}'`)[0].n === 0);
const fam3 = await familyStart(s1);
check('after a cancel another family can start', !!fam3.checkout, fam3.r.status);
r = await fam3.f.req('POST', `${fam3.checkout}/pay`, ...FORM({ webhook: '1' }));
r = await fam3.f.get(path_(r.location));
check('the family sees a thank-you naming the deposit', /Thank you/.test(r.data) && /your deposit for Juniper/.test(r.data), String(r.data).slice(0, 300));
check('the puppy is now pending', availability(p1) === 'pending', availability(p1));
let fp = sql(`SELECT * FROM family_payments WHERE puppy_id = '${p1}' AND status = 'paid'`);
check('one paid deposit of $300 plus the $9 card fee and no tax, with no share while the setting is 0', fp.length === 1 && fp[0].amount_cents === 30900 && fp[0].base_cents === 30000
  && fp[0].card_fee_cents === 900 && fp[0].tax_cents === 0 && fp[0].fee_cents === 0 && fp[0].reserved === 1, JSON.stringify(fp));
check('no family details are stored', !Object.keys(fp[0]).some((k) => /email|phone|name/.test(k) && k !== 'puppy_name'));
const mail = (await new Client(PORTAL).get(`/dev/mail.json?to=${encodeURIComponent(A.email)}`)).data;
check('the breeder is emailed about the deposit', Array.isArray(mail) && mail.some((m) => /A family paid a deposit for Juniper/.test(m.subject)));
r = await new Client(PORTAL).get(`/reserve/${s1}`);
check('the Reserve page for a pending puppy says so', /already reserved and pending/.test(r.data));
r = await fam3.f.get(`/reserve/done?p=${fp[0].id}`);
check('opening the thank-you page again records nothing twice', sql(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'deposit.paid' AND entity_id = '${p1}'`)[0].n === 1);

// The webhook is lost, and the thank-you page records the payment instead.
const fam4 = await familyStart(s2);
r = await fam4.f.req('POST', `${fam4.checkout}/pay`, ...FORM({ webhook: '0' }));
check('before the thank-you page loads, nothing is recorded', availability(p2) === 'available');
r = await fam4.f.get(path_(r.location));
check('the thank-you page records a payment whose webhook was lost', /Thank you/.test(r.data) && availability(p2) === 'pending');

// ---------------------------------------------------------------- the full price
const fam6 = await familyStart(s3, 'full');
r = await fam6.f.get(fam6.checkout);
check('the full price is $1,500 + $45 fee + $108.15 tax = $1,653.15', /\$1,653\.15 full-price payment/.test(r.data), String(r.data).slice(0, 300));
r = await fam6.f.req('POST', `${fam6.checkout}/pay`, ...FORM({ webhook: '1' }));
r = await fam6.f.get(path_(r.location));
check('the family sees a thank-you naming the payment in full', /payment in full for Hazel/.test(r.data), String(r.data).slice(0, 300));
fp = sql(`SELECT kind, amount_cents, base_cents, card_fee_cents, tax_cents, reserved FROM family_payments WHERE puppy_id = '${p3}' AND status = 'paid'`);
check('the full price is recorded in its parts and the puppy is placed', fp.length === 1 && fp[0].kind === 'full' && fp[0].amount_cents === 165315 && fp[0].base_cents === 150000
  && fp[0].card_fee_cents === 4500 && fp[0].tax_cents === 10815 && fp[0].reserved === 1 && availability(p3) === 'placed', JSON.stringify(fp));
let mail2 = (await new Client(PORTAL).get(`/dev/mail.json?to=${encodeURIComponent(A.email)}`)).data;
check('the breeder is emailed about the full price, and told Hazel is now placed', mail2.some((m) => /A family paid the full price for Hazel/.test(m.subject) && /Hazel is now marked placed/.test(m.body || '')), JSON.stringify(mail2.map((m) => m.subject)));

// ---------------------------------------------------------------- the balance after a deposit
s = (await A.c.get('/api/stripe-connect')).data;
const dep = s.payments.find((x) => x.puppy === 'Juniper' && x.kind === 'deposit');
check('the card lists the paid deposit with its $1,344.15 balance ($1,200 + $36 fee + $108.15 tax)', dep && dep.balance_cents === 134415, JSON.stringify(s.payments));
check('the full-price payment has no balance', s.payments.some((x) => x.puppy === 'Hazel' && x.kind === 'full' && x.balance_cents === 0));
r = await B.c.post('/api/stripe-connect/balance-link', { id: dep.id });
check('another kennel cannot get a balance link for this deposit', r.status === 400, r.status);
r = await A.c.post('/api/stripe-connect/balance-link', { id: dep.id });
const firstLink = r.data.url;
check('the breeder gets a balance link', r.status === 200 && /\/reserve\/balance\/[\w-]{30,}$/.test(firstLink) && r.data.balance_cents === 134415, JSON.stringify(r.data));
r = await A.c.post('/api/stripe-connect/balance-link', { id: dep.id });
const link = new URL(r.data.url).pathname;
r = await new Client(PORTAL).get(new URL(firstLink).pathname);
check('a new link stops the old one working', r.status === 404 && /not valid any more/.test(r.data), r.status);
r = await new Client(PORTAL).get(link);
check('the balance page says Pay the balance, with no amounts', r.status === 200 && /Pay the balance<\/button>/.test(r.data) && !/\$\d/.test(r.data) && /Sales tax is added to the balance/.test(r.data), String(r.data).slice(0, 400));
const famB = new Client(PORTAL);
r = await famB.req('POST', link, ...FORM({}));
const balCheckout = hop(r);
check('paying the balance opens the payment page', balCheckout && /^\/sim\/family\/cs_sim_/.test(balCheckout), r.status);
r = await new Client(PORTAL).req('POST', link, ...FORM({}));
check('a second balance payment cannot start while one is open', r.status === 409, r.status);
r = await famB.req('POST', `${balCheckout}/pay`, ...FORM({ webhook: '1' }));
r = await famB.get(path_(r.location));
check('the family sees a thank-you naming the balance', /your balance for Juniper/.test(r.data), String(r.data).slice(0, 300));
fp = sql(`SELECT kind, amount_cents, deposit_id, reserved FROM family_payments WHERE puppy_id = '${p1}' AND kind = 'balance' AND status = 'paid'`);
check('the balance is recorded against its deposit, deposit plus balance equal the full price with fee and tax, and the puppy is placed', fp.length === 1 && fp[0].amount_cents === 134415 && 30900 + 134415 === 165315 && fp[0].deposit_id === dep.id && fp[0].reserved === 0 && availability(p1) === 'placed', JSON.stringify(fp));
r = await new Client(PORTAL).get(link);
check('the balance link says it is already paid', /already paid/.test(r.data));
s = (await A.c.get('/api/stripe-connect')).data;
check('the card shows the balance paid and offers no more link', s.payments.some((x) => x.id === dep.id && x.balance_paid && x.balance_cents === 0));
r = await A.c.post('/api/stripe-connect/balance-link', { id: dep.id });
check('a link for a paid balance is refused', r.status === 400 && /already paid/.test(r.data.error || JSON.stringify(r.data)), JSON.stringify(r.data));
mail2 = (await new Client(PORTAL).get(`/dev/mail.json?to=${encodeURIComponent(A.email)}`)).data;
check('the breeder is emailed about the balance, and told Juniper is now placed', mail2.some((m) => /A family paid the balance for Juniper/.test(m.subject) && /paid in full and marked placed/.test(m.body || '')), JSON.stringify(mail2.map((m) => m.subject)));

// ---------------------------------------------------------------- Puppy Connection's share
r = await admin.put('/api/settings', { family_fee_percent: '10' });
check('the admin can set a share', r.status === 200, JSON.stringify(r.data));
r = await admin.put('/api/settings', { family_fee_percent: '75' });
check('a share over 50 percent is refused', r.status === 400);
const p4 = await listedPuppy(A.c, litter, 'Willow', { deposit: 400 });
const fam5 = await familyStart(slugOf(p4));
fp = sql(`SELECT fee_cents FROM family_payments WHERE puppy_id = '${p4}'`);
check('a 10 percent share comes off a $400 deposit as $40', fp.length === 1 && fp[0].fee_cents === 4000, JSON.stringify(fp));
r = await fam5.f.req('POST', `${fam5.checkout}/cancel`, ...FORM({}));
await fam5.f.get(path_(r.location));
await admin.put('/api/settings', { family_fee_percent: '0' });

r = await admin.get('/api/family-payments');
const mine = r.data.rows.filter((x) => x.business_name === A.name);
check('the admin lists each payment with its kind and the kennel taking them', mine.length === 4 && mine.filter((x) => x.kind === 'deposit').length === 2 && mine.some((x) => x.kind === 'full') && mine.some((x) => x.kind === 'balance') && r.data.accounts.some((a) => a.business_name === A.name), JSON.stringify(mine).slice(0, 400));

// ---------------------------------------------------------------- unlinking
r = await A.c.post('/api/stripe-connect/unlink', {});
check('the main contact can stop taking payments', r.status === 200 && (await A.c.get('/api/stripe-connect')).data.account === null);
site = await exported();
check('after unlinking, no puppy of theirs links to a Reserve page', !site.puppies.some((p) => p.reserve && p.breeder === site.puppies.find((x) => x.slug === s1).breeder));

// ---------------------------------------------------------------- setting up a new account
r = await B.c.post('/api/stripe-connect/new', {});
check('Set up a new Stripe account opens Stripe\'s sign-up', r.status === 200 && /\/sim\/connect\/onboard\/acct_sim_/.test(r.data.url), JSON.stringify(r.data));
const onboard = new URL(r.data.url).pathname;
s = (await B.c.get('/api/stripe-connect')).data;
check('an unfinished sign-up shows as not ready', s.account && s.account.how === 'created' && !s.account.ready && !s.account.details_submitted, JSON.stringify(s));
r = await B.c.req('POST', onboard, ...FORM({ do: 'later' }));
r = await B.c.get(path_(r.location));
check('leaving the sign-up unfinished comes back as pending', r.location === '/#/account?stripe=pending', r.location);
r = await B.c.get('/stripe/connect/refresh');
check('a stale sign-up link gets a fresh one', r.status === 303 && new URL(r.location, PORTAL).pathname === onboard, r.location);
r = await B.c.post('/api/stripe-connect/new', {});
check('Finish Stripe sign-up carries on with the same account', new URL(r.data.url).pathname === onboard);
r = await B.c.req('POST', onboard, ...FORM({ do: 'finish' }));
r = await B.c.get(path_(r.location));
check('finishing the sign-up comes back ready', r.location === '/#/account?stripe=ready', r.location);
site = await exported();
check('the new account\'s puppy now links to its Reserve page', site.puppies.find((p) => p.slug === sb).reserve === `${PORTAL}/reserve/${sb}`);
check('the site is marked changed when an account starts taking payments', sql('SELECT dirty FROM site_state WHERE id = 1')[0].dirty === 1);

// ---------------------------------------------------------------- Amber links a kennel she manages
// Amber manages some kennels' Stripe accounts (2026-11-28), so Manage as this breeder can link them.
const C = await breeder('operator');
await C.c.put('/api/account/access', { on: true });
const mint = await admin.post(`/api/breeders/${C.id}/manage`, {});
const op = new Client(PORTAL);
await op.get(new URL(mint.data.url).pathname + new URL(mint.data.url).search);
s = (await op.get('/api/stripe-connect')).data;
check('an operator managing the kennel can connect its Stripe account', s.can_manage === true, JSON.stringify(s));
r = await op.post('/api/stripe-connect/link', {});
const opState = new URL(r.data.url).searchParams.get('state');
r = await op.req('POST', '/sim/connect/oauth', ...FORM({ state: opState, do: 'link' }));
r = await op.get(path_(r.location));
const opRow = sql(`SELECT connected_by FROM breeder_stripe_accounts WHERE breeder_id = '${C.id}'`)[0];
check('the operator links it, recorded as the operator acting for the kennel', r.location === '/#/account?stripe=linked' && opRow && /acting for/.test(opRow.connected_by), JSON.stringify(opRow));
check('the link is in the audit log under the operator', sql(`SELECT COUNT(*) AS n FROM audit_log WHERE action = 'stripe.link' AND entity_id = '${C.id}' AND actor_type = 'operator'`)[0].n === 1);

console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
