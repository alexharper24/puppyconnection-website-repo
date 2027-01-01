// Subscription plans against Stripe's own test mode, from the two local Workers running with
// PAYMENTS_MODE=stripe and STRIPE_MODE=test. Stripe cannot reach a local Worker, so this script
// reads each event from Stripe and hands it to /stripe/webhook itself, signed with the local
// webhook secret, which runs the same check and the same code a live webhook does.
//
// The two Stripe Checkout pages are paid by hand with a Stripe test card. The script writes each
// address to PAY_FILE and waits for the payment.
//
//   PORTAL=http://localhost:8817 ADMIN=http://localhost:8818 STRIPE_SECRET_KEY=<a test key>
//   STRIPE_WEBHOOK_SECRET=<the local value> PAY_FILE=<a file> node app/dev/plans-stripe-test.mjs
//
// It refuses a key that is not a test key.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Client, signUp } from './e2e.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORTAL = process.env.PORTAL || 'http://localhost:8787';
const ADMIN = process.env.ADMIN || 'http://localhost:8788';
const KEY = process.env.STRIPE_SECRET_KEY || '';
const WHSEC = process.env.STRIPE_WEBHOOK_SECRET || '';
const PAY_FILE = process.env.PAY_FILE || path.join(HERE, '..', '.state', 'stripe-pay-url.txt');
const VERSION = process.env.STRIPE_API_VERSION || '2026-09-30.endive';
if (!/^sk_test_/.test(KEY)) { console.error('STRIPE_SECRET_KEY must be a Stripe test key.'); process.exit(2); }
if (!WHSEC) { console.error('STRIPE_WEBHOOK_SECRET is not set.'); process.exit(2); }

let fails = 0, passes = 0;
function check(label, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail !== undefined ? `\n      ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`.slice(0, 600) : ''}`);
  if (ok) passes += 1; else fails += 1;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function stripe(method, p, params) {
  const res = await fetch(`https://api.stripe.com/v1${p}${method === 'GET' && params ? `?${new URLSearchParams(params)}` : ''}`, {
    method, headers: { authorization: `Bearer ${KEY}`, 'stripe-version': VERSION, 'content-type': 'application/x-www-form-urlencoded' },
    body: method === 'GET' || !params ? undefined : new URLSearchParams(params),
  });
  return res.json();
}

// Every event Stripe made since the test began, oldest first, handed to the local webhook once each.
const started = Math.floor(Date.now() / 1000) - 5;
const delivered = new Set();
const seenTypes = {};
async function deliver(mine) {
  await sleep(4000);
  const list = await stripe('GET', '/events', { limit: '100', 'created[gte]': String(started) });
  const results = [];
  for (const ev of (list.data || []).reverse()) {
    if (delivered.has(ev.id)) continue;
    const o = ev.data.object;
    if (!mine(o)) continue;
    delivered.add(ev.id);
    const raw = JSON.stringify(ev);
    const t = Math.floor(Date.now() / 1000);
    const v1 = crypto.createHmac('sha256', WHSEC).update(`${t}.${raw}`).digest('hex');
    const res = await fetch(`${PORTAL}/stripe/webhook`, { method: 'POST', headers: { 'content-type': 'application/json', 'stripe-signature': `t=${t},v1=${v1}` }, body: raw });
    seenTypes[ev.type] = (seenTypes[ev.type] || 0) + 1;
    results.push({ type: ev.type, status: res.status, body: (await res.text()).slice(0, 160), api_version: ev.api_version });
  }
  return results;
}
const allOk = (rs) => rs.length > 0 && rs.every((r) => r.status === 200);

async function payByHand(what, url) {
  const id = (url.match(/cs_test_[A-Za-z0-9]+/) || [])[0];
  fs.writeFileSync(PAY_FILE, `${what}\n${url}\n`);
  console.log(`WAIT  ${what}: pay the Stripe Checkout page named in ${PAY_FILE}`);
  for (let i = 0; i < 180; i += 1) {
    const s = await stripe('GET', `/checkout/sessions/${id}`);
    if (s.status === 'complete') { fs.writeFileSync(PAY_FILE, ''); return s; }
    await sleep(5000);
  }
  throw new Error(`${what} was not paid within 15 minutes`);
}

const stamp = Date.now().toString(36);
const admin = new Client(ADMIN);
const jpg = new Uint8Array(fs.readFileSync(path.join(HERE, 'fixtures/gps-test.jpg')));
const email = `stripe-plan-${stamp}@breeders.test`;
const name = `Stripe Plan ${stamp}`;
const c = (await signUp(email, name)).c;
const me = (await c.get('/api/me')).data;
if (!me || !me.profile) throw new Error('sign-up failed');
await c.put('/api/profile', { version: me.profile.version, business_name: name, public_phone: '555-0100', city: 'Goshen', state: 'IN', description: 'A practice kennel.' });
await c.post('/api/profile/submit', { accept_terms: true, confirm_seller: true, reference: { name: 'Dr. Sam Example', role: 'vet', contact: '(260) 555-0199' } });
await admin.post(`/api/breeders/${me.id}/approve`, {});
const litter = (await c.post('/api/litters', { breed_id: 'breed-havanese', born_on: '2026-09-01', ready_on: '2026-10-27' })).data.id;
const ids = [];
for (const n of ['S1', 'S2', 'S3', 'S4']) {
  const r = await c.post('/api/puppies', { color: 'Red', litter_id: litter, name: n, sex: 'female', price: '2000' });
  await c.req('POST', `/api/puppies/${r.data.id}/photos`, jpg, { headers: { 'content-type': 'image/jpeg' } });
  ids.push(r.data.id);
}
const pups = async () => (await c.get('/api/listings')).data.litters.flatMap((l) => l.puppies);
const pup = async (id) => (await pups()).find((p) => p.id === id);
const rel = (u) => new URL(u).pathname + new URL(u).search;

let r = await c.get('/api/config');
check('the portal is in Stripe mode with plans on', r.data.plans === true, r.data);
r = await c.get('/api/plan');
check('the Plan page offers Starter and Plus, and not Premier', JSON.stringify(r.data.plans.map((p) => p.key)) === '["starter","plus"]' && r.data.current === null, r.data.plans);

// ---- subscribe
r = await c.post('/api/plan/checkout', { plan: 'starter' });
check('choosing Starter opens a Stripe Checkout page', r.status === 201 && /^https:\/\/checkout\.stripe\.com\//.test(r.data.url), r.data);
let cs = await payByHand('Starter plan, $49 a month', r.data.url);
const SUB = typeof cs.subscription === 'string' ? cs.subscription : cs.subscription.id;
const CUS = typeof cs.customer === 'string' ? cs.customer : cs.customer.id;
const mine = (o) => o.customer === CUS || o.id === CUS || o.id === SUB || o.subscription === SUB;
check('Stripe made a subscription in test mode', /^sub_/.test(SUB) && cs.livemode === false && cs.mode === 'subscription', { mode: cs.mode, livemode: cs.livemode });
r = await c.get(`/plan/success?session_id=${cs.id}`);
check('the return from Checkout starts the plan', r.status >= 300 && r.status < 400 && /started=1/.test(r.location || ''), r.location);
r = await c.get('/api/plan');
check('the plan is Starter, 0 of 20, active, with a next payment date', r.data.current?.key === 'starter' && r.data.current.in_use === 0 && r.data.current.limit === 20 && r.data.current.status === 'active' && !!r.data.current.current_period_end, r.data.current);
let d = await deliver(mine);
check('the webhook takes every event Stripe sent for the new plan', allOk(d), d);
check('those included the subscription being created and the first invoice paid', d.some((e) => e.type === 'customer.subscription.created') && d.some((e) => e.type === 'invoice.paid'), d.map((e) => e.type));
console.log(`NOTE  events arrive rendered as API version ${d[0]?.api_version}`);
r = await admin.get('/api/plans');
const row = () => r.data.kennels.find((k) => k.breeder_id === me.id);
check('the admin shows the kennel on Starter with $49 of plan income', row()?.plan_key === 'starter' && r.data.months.some((m) => m.plan_key === 'starter' && m.income_cents >= 4900), { row: row(), months: r.data.months });
r = await c.get(`/dev/mail.json?to=${encodeURIComponent(email)}`);
check('the breeder got the plan started email, once', Array.isArray(r.data) && r.data.filter((m) => /Starter plan has started/.test(m.subject)).length === 1, Array.isArray(r.data) ? r.data.map((m) => m.subject) : r.data);

// ---- list with no checkout
r = await c.post('/api/listings/plan', { puppy_ids: [ids[0], ids[1]] });
check('two puppies list with no checkout', r.status === 200 && r.data.listed === 2 && r.data.in_use === 2, r.data);
check('and are public', (await pup(ids[0])).is_public && (await pup(ids[1])).is_public);

// FAILED_ONLY=1 skips from here to the failed card, for a second run of that part alone.
const FULL = !process.env.FAILED_ONLY;
let sub;
if (FULL) {
// ---- change plan
r = await c.post('/api/plan/change', { plan: 'plus' });
check('moving up to Plus is accepted', r.status === 200 && r.data.current?.key === 'plus' && r.data.current.limit === 50, r.data.current || r.data);
sub = await stripe('GET', `/subscriptions/${SUB}`);
check('Stripe has the subscription on the Plus price and charged the difference', sub.items.data[0].price.unit_amount === 9900 && sub.status === 'active', { amount: sub.items.data[0].price.unit_amount, status: sub.status });
d = await deliver(mine);
check('the webhook takes the change events and the plan stays Plus', allOk(d) && (await c.get('/api/plan')).data.current.key === 'plus', d);

// ---- reach the limit, and pay for an extra puppy
await admin.req('PUT', `/api/breeders/${me.id}/plan`, { premier_enabled: true, limit_override: 2 });
r = await c.post('/api/listings/plan', { puppy_ids: [ids[2]] });
check('at the limit the third puppy is refused', r.status === 409 && r.data.reason === 'at_limit', r.data);
r = await c.get('/api/plan');
check('Premier now shows for this kennel, at $189', r.data.plans.some((p) => p.key === 'premier' && p.price_cents === 18900), r.data.plans);
r = await c.post('/api/checkouts', { puppy_ids: [ids[2]] });
check('the extra puppy opens a Stripe Checkout page for a single listing', r.status === 201 && /^https:\/\/checkout\.stripe\.com\//.test(r.data.url), r.data);
const extra = await payByHand('Single listing for one extra puppy, $14.99', r.data.url);
check('Stripe took $14.99 as a one-time payment', extra.mode === 'payment' && extra.amount_total === 1499, { mode: extra.mode, amount: extra.amount_total });
await c.get(`/checkout/success?session_id=${extra.id}`);
d = await deliver((o) => mine(o) || o.id === extra.id || o.id === extra.payment_intent || o.payment_intent === extra.payment_intent);
check('the webhook takes the single listing payment', allOk(d), d);
const p2 = await pup(ids[2]);
check('the extra puppy is public as a paid single listing, and uses no plan place', p2.is_public && p2.payment_state === 'paid' && (await c.get('/api/plan')).data.current.in_use === 2, p2);

// ---- update card, stop and keep
r = await c.post('/api/plan/card', {});
check('Update card opens Stripe\'s own page', r.status < 300 && /^https:\/\/billing\.stripe\.com\//.test(r.data.url || ''), r.data);
r = await c.post('/api/plan/stop', {});
sub = await stripe('GET', `/subscriptions/${SUB}`);
check('Stop plan sets it to end with the paid month, at Stripe and in the portal', r.data.current?.stopping === true && sub.cancel_at_period_end === true && r.data.current.status === 'active', r.data.current);
r = await c.post('/api/plan/keep', {});
sub = await stripe('GET', `/subscriptions/${SUB}`);
check('Keep my plan undoes it', r.data.current?.stopping === false && sub.cancel_at_period_end === false, r.data.current);
d = await deliver(mine);
check('the webhook takes the stop and keep events', allOk(d), d);
}

// ---- a failed card. Stripe's failing test card is made the card on file, then a charge is made.
let pm = await stripe('POST', '/payment_methods/pm_card_chargeCustomerFail/attach', { customer: CUS });
await stripe('POST', `/subscriptions/${SUB}`, { default_payment_method: pm.id });
// A move up billed at once is the charge that fails, which is how Stripe leaves a paid subscription past due.
sub = await stripe('GET', `/subscriptions/${SUB}`);
const upKey = sub.items.data[0].price.unit_amount === 4900 ? 'pc_plan_plus' : 'pc_plan_premier';
const up = (await stripe('GET', '/prices', { 'lookup_keys[]': upKey })).data[0];
sub = await stripe('POST', `/subscriptions/${SUB}`, { 'items[0][id]': sub.items.data[0].id, 'items[0][price]': up.id, proration_behavior: 'always_invoice', payment_behavior: 'allow_incomplete' });
check('Stripe reports the plan past due after the card fails', sub.status === 'past_due', sub.status || sub);
d = await deliver(mine);
check('the webhook takes the failed payment', allOk(d) && d.some((e) => e.type === 'invoice.payment_failed'), d);
r = await c.get('/api/plan');
check('the portal shows the plan past due', r.data.current?.status === 'past_due', r.data.current);
check('the listed puppies stay on the site', (await pup(ids[0])).is_public && (await pup(ids[1])).is_public);
await admin.req('PUT', `/api/breeders/${me.id}/plan`, { premier_enabled: true, limit_override: null });
r = await c.post('/api/listings/plan', { puppy_ids: [ids[3]] });
check('a new plan listing waits while the payment is owed', r.status === 409 && r.data.reason === 'past_due', r.data);
const st = await admin.get('/api/plans');
check('the failed card shows in the admin', st.data.kennels.find((k) => k.breeder_id === me.id)?.status === 'past_due', st.data.kennels.find((k) => k.breeder_id === me.id));

// ---- the card is put right
pm = await stripe('POST', '/payment_methods/pm_card_visa/attach', { customer: CUS });
await stripe('POST', `/subscriptions/${SUB}`, { default_payment_method: pm.id });
sub = await stripe('GET', `/subscriptions/${SUB}`);
const inv = typeof sub.latest_invoice === 'string' ? sub.latest_invoice : sub.latest_invoice.id;
const paid = await stripe('POST', `/invoices/${inv}/pay`, { payment_method: pm.id });
check('the owed invoice is paid with a good card', paid.status === 'paid', paid.status || paid);
d = await deliver(mine);
r = await c.get('/api/plan');
check('the plan is active again', allOk(d) && r.data.current?.status === 'active', { d, cur: r.data.current });
r = await c.post('/api/listings/plan', { puppy_ids: [ids[3]] });
check('and plan listing works again', r.status === 200 && r.data.listed === 1, r.data);

// ---- the plan ends
await stripe('DELETE', `/subscriptions/${SUB}`);
d = await deliver(mine);
check('the webhook takes the plan ending', allOk(d) && d.some((e) => e.type === 'customer.subscription.deleted'), d);
const end = Object.fromEntries((await pups()).map((p) => [p.name, p]));
check('the three puppies listed on the plan are off the site', !end.S1.is_public && !end.S2.is_public && !end.S4.is_public, [end.S1.publication_state, end.S2.publication_state, end.S4.publication_state]);
if (FULL) check('the single listing that was paid for stays up', end.S3.is_public);
r = await c.get('/api/plan');
check('the Plan page offers the plans again', r.data.current === null);
r = await c.get(`/dev/mail.json?to=${encodeURIComponent(email)}`);
check('the breeder got the plan ended email', Array.isArray(r.data) && r.data.some((m) => /plan has ended/.test(m.subject)), Array.isArray(r.data) ? r.data.map((m) => m.subject) : r.data);

console.log(`\nevents handled: ${Object.entries(seenTypes).map(([k, v]) => `${k} ${v}`).join(', ')}`);
console.log(`${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
