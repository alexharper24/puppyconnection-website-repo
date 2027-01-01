// Subscription plans over HTTP, against the two local Workers in practice mode (PAYMENTS_MODE sim):
// subscribe, list without a checkout, reach the limit, pay for an extra puppy, change plan, a failed
// card, stop the plan and the plan ending, with Amber's admin beside it.
//
//   PORTAL=http://localhost:8817 ADMIN=http://localhost:8818 node app/dev/plans-http-test.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, signUp } from './e2e.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PORTAL = process.env.PORTAL || 'http://localhost:8787';
const ADMIN = process.env.ADMIN || 'http://localhost:8788';
const FORM = { headers: { 'content-type': 'application/x-www-form-urlencoded' } };

let fails = 0, passes = 0;
function check(label, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail !== undefined ? `\n      ${typeof detail === 'string' ? detail : JSON.stringify(detail)}`.slice(0, 500) : ''}`);
  if (ok) passes += 1; else fails += 1;
}

const stamp = Date.now().toString(36);
const admin = new Client(ADMIN);
const jpg = new Uint8Array(fs.readFileSync(path.join(HERE, 'fixtures/gps-test.jpg')));

async function kennel(tag, puppies) {
  const email = `plan-${tag.toLowerCase()}-${stamp}@breeders.test`;
  const up = await signUp(email, `Plan ${tag} ${stamp}`);
  const c = up.c;
  const me = (await c.get('/api/me')).data;
  if (!me || !me.profile) throw new Error(`sign-up failed: start ${up.start.status} ${JSON.stringify(up.start.data)}, link ${up.link}, verify ${up.verify.status}, me ${JSON.stringify(me)}`);
  await c.put('/api/profile', { version: me.profile.version, business_name: `Plan ${tag} ${stamp}`, public_phone: '555-0100', city: 'Goshen', state: 'IN', description: 'A practice kennel.' });
  await c.post('/api/profile/submit', { accept_terms: true, confirm_seller: true, reference: { name: 'Dr. Sam Example', role: 'vet', contact: '(260) 555-0199' } });
  await admin.post(`/api/breeders/${me.id}/approve`, {});
  const litter = (await c.post('/api/litters', { breed_id: 'breed-havanese', born_on: '2026-09-01', ready_on: '2026-10-27' })).data.id;
  const ids = [];
  for (let i = 0; i < puppies; i += 1) {
    const r = await c.post('/api/puppies', { color: 'Red', litter_id: litter, name: `${tag}${i + 1}`, sex: 'female', price: '2000' });
    await c.req('POST', `/api/puppies/${r.data.id}/photos`, jpg, { headers: { 'content-type': 'image/jpeg' } });
    ids.push(r.data.id);
  }
  return { c, id: me.id, email, ids };
}
const pups = async (c) => (await c.get('/api/listings')).data.litters.flatMap((l) => l.puppies);
const byId = async (c, id) => (await pups(c)).find((p) => p.id === id);
const path_ = (u) => new URL(u).pathname + new URL(u).search;

const a = await kennel('A', 4);
const b = await kennel('B', 1);
const c = a.c;

// ---- before a plan
let r = await c.get('/api/config');
check('the portal says plans are on', r.data.plans === true, r.data);
r = await new Client(PORTAL).get('/api/plan');
check('the Plan page needs a sign-in', r.status === 401);
r = await c.get('/api/plan');
check('the Plan page offers Starter up to 20 for $49 and Plus up to 50 for $99, and not Premier',
  r.status === 200 && JSON.stringify(r.data.plans.map((p) => [p.name, p.limit, p.price_cents])) === '[["Starter",20,4900],["Plus",50,9900]]' && r.data.current === null, r.data);
r = await c.post('/api/listings/plan', { puppy_ids: [a.ids[0]] });
check('with no plan, listing without a checkout is refused', r.status === 409 && r.data.reason === 'no_plan', r.data);
r = await c.post('/api/plan/checkout', { plan: 'premier' });
check('Premier cannot be chosen until Puppy Connection turns it on', r.status === 403, r.data);

// ---- Amber turns Premier on, and sets a small limit so the test reaches it
r = await admin.req('PUT', `/api/breeders/${a.id}/plan`, { premier_enabled: true, limit_override: null });
check('Amber turns Premier on in the breeder drawer', r.status === 200 && r.data.plan.premier_enabled === true, r.data.plan);
r = await c.get('/api/plan');
check('now this breeder sees Premier, up to 100 for $189', r.data.plans.some((p) => p.name === 'Premier' && p.limit === 100 && p.price_cents === 18900));
check('the other breeder still does not', !(await b.c.get('/api/plan')).data.plans.some((p) => p.key === 'premier'));

// ---- subscribe
r = await c.post('/api/plan/checkout', { plan: 'starter' });
check('choosing Starter opens the checkout', r.status === 201 && /\/sim\/plan\/cs_sim_/.test(r.data.url), r.data);
const sessionPath = new URL(r.data.url).pathname;
r = await c.get(sessionPath);
check('the checkout shows $49 a month', r.status === 200 && /\$49 a month/.test(r.data), String(r.data).slice(0, 200));
check("another breeder cannot open this checkout", (await b.c.get(sessionPath)).status === 404);
r = await c.req('POST', `${sessionPath}/pay`, new URLSearchParams({}), FORM);
check('paying returns to the plan success page', r.status === 303 && r.location.includes('/plan/success'), r.location);
r = await c.get(path_(r.location));
check('which lands on the Plan page as started', r.status === 303 && r.location.includes('#/plan?started=1'), r.location);
r = await c.get('/api/plan');
check('the plan is Starter, 0 of 20 places in use', r.data.current?.name === 'Starter' && r.data.current.in_use === 0 && r.data.current.limit === 20 && r.data.current.status === 'active', r.data.current);
r = await c.get(`/dev/mail.json?to=${encodeURIComponent(a.email)}`);
check('the breeder got the plan started email', r.data.some((m) => /Starter plan has started/.test(m.subject)), r.data.map((m) => m.subject));
r = await c.post('/api/plan/checkout', { plan: 'plus' });
check('a second plan cannot be started', r.status === 400);

// ---- list with no checkout, up to the limit (Amber's own limit of 2 for this test)
r = await admin.req('PUT', `/api/breeders/${a.id}/plan`, { premier_enabled: true, limit_override: 2 });
check("Amber's own limit shows on the plan", r.data.plan.limit === 2 && r.data.plan.limit_override === 2, r.data.plan);
r = await c.get('/api/listings');
check('the listings carry the plan: 0 of 2 with room', r.data.plan.reason === null && r.data.plan.in_use === 0 && r.data.plan.room === 2, r.data.plan);
r = await b.c.post('/api/listings/plan', { puppy_ids: [a.ids[0]] });
check("another breeder cannot list this kennel's puppy", r.status === 404 || r.status === 409, r.data);
r = await c.post('/api/listings/plan', { puppy_ids: [a.ids[0], a.ids[1]] });
check('two puppies list with no checkout', r.status === 200 && r.data.listed === 2 && r.data.in_use === 2 && r.data.limit === 2, r.data);
let p0 = await byId(c, a.ids[0]);
check('they are public', p0.is_public && p0.publication_state === 'published' && (await byId(c, a.ids[1])).is_public, p0);
r = await c.get('/api/checkouts');
check('no payment was started for them', r.data.length === 0, r.data);
r = await c.post('/api/listings/plan', { puppy_ids: [a.ids[2]] });
check('at the limit the third is refused', r.status === 409 && r.data.reason === 'at_limit' && r.data.in_use === 2, r.data);

// ---- pay for an extra puppy
r = await c.post('/api/checkouts', { puppy_ids: [a.ids[2]] });
check('the extra puppy goes to the $14.99 checkout', r.status === 201 && /\/sim\/checkout\//.test(r.data.url), r.data);
const extraPath = new URL(r.data.url).pathname;
check('for $14.99', /\$14\.99/.test((await c.get(extraPath)).data));
r = await c.req('POST', `${extraPath}/pay`, new URLSearchParams({ webhook: '1' }), FORM);
await c.get(path_(r.location));
check('and is public as a single listing, taking no place', (await byId(c, a.ids[2])).is_public && (await c.get('/api/plan')).data.current.in_use === 2);

// ---- placing frees a place
p0 = await byId(c, a.ids[0]);
r = await c.put(`/api/puppies/${a.ids[0]}/availability`, { availability: 'placed', version: p0.version });
check('marking a puppy placed frees its place', r.status === 200 && (await c.get('/api/plan')).data.current.in_use === 1);
r = await c.post('/api/listings/plan', { puppy_ids: [a.ids[3]] });
check('so the next puppy lists on the plan', r.status === 200 && r.data.listed === 1 && r.data.in_use === 2, r.data);
p0 = await byId(c, a.ids[0]);
r = await c.put(`/api/puppies/${a.ids[0]}/availability`, { availability: 'available', version: p0.version });
check('the placed puppy cannot come back while every place is in use', r.status === 409 && /Every place/.test(r.data.error || ''), r.data);

// ---- change plan
r = await admin.req('PUT', `/api/breeders/${a.id}/plan`, { premier_enabled: true, limit_override: null });
r = await c.post('/api/plan/change', { plan: 'plus' });
check('moving up to Plus: 2 of 50', r.status === 200 && r.data.current.name === 'Plus' && r.data.current.limit === 50 && r.data.current.in_use === 2, r.data);
r = await c.post('/api/plan/change', { plan: 'premier' });
check('moving up to Premier, which Amber turned on: 2 of 100', r.status === 200 && r.data.current.name === 'Premier' && r.data.current.limit === 100, r.data);
r = await c.post('/api/plan/change', { plan: 'starter' });
check('moving down to Starter', r.status === 200 && r.data.current.name === 'Starter' && r.data.current.limit === 20, r.data);
r = await b.c.post('/api/plan/change', { plan: 'plus' });
check('a breeder with no plan cannot change one', r.status === 400);

// ---- a failed card
r = await c.post('/sim/plan-event', { what: 'fail' });
check('Stripe reports the card failed', r.status === 200 && /payment failed/.test(r.data.result), r.data);
r = await c.get('/api/plan');
check('the Plan page says so, and the listings stay up', r.data.current.status === 'past_due' && (await byId(c, a.ids[1])).is_public, r.data.current);
r = await c.get('/api/listings');
check('new plan listings are paused', r.data.plan.reason === 'past_due');
r = await admin.get('/api/plans');
const mine = (r.data.kennels || []).find((k) => k.breeder_id === a.id);
check("Amber's Plans screen shows the failed card before anything comes down", r.status === 200 && r.data.failed >= 1 && mine?.status === 'past_due' && mine.in_use === 2, mine);
check('and her menu counts it', (await admin.get('/api/stats')).data.plan_failed >= 1);
r = await c.post('/sim/plan-event', { what: 'paid' });
check('once the card is paid the plan is active again', (await c.get('/api/plan')).data.current.status === 'active', r.data);
r = await admin.get('/api/plans');
check('plan income this month includes the two Starter payments', r.data.months.some((m) => m.plan_key === 'starter' && m.income_cents >= 9800), r.data.months);
check('and the monthly figure counts this plan', r.data.monthly_cents >= 4900);

// ---- stop, keep, stop, and the end of the paid month
r = await c.post('/api/plan/stop', {});
check('stopping the plan keeps it until the end of the paid month', r.status === 200 && r.data.current.stopping === true && r.data.current.status === 'active', r.data.current);
r = await c.post('/api/plan/keep', {});
check('Keep my plan undoes it', r.data.current.stopping === false);
await c.post('/api/plan/stop', {});
r = await c.post('/sim/plan-event', { what: 'end' });
check('the paid month ends and the plan with it', r.status === 200 && /ended, 2 off the site/.test(r.data.result), r.data);
const after = await pups(c);
const state = Object.fromEntries(after.map((p) => [p.name, p]));
check('the two available plan puppies are off the site', !state.A2.is_public && !state.A4.is_public && state.A2.publication_state === 'expired');
check('the single listing that was paid for stays up', state.A3.is_public);
check('the placed puppy stays on the site as placed', state.A1.is_public && state.A1.availability === 'placed');
check('each one can be listed again for $14.99', state.A2.pay_block === null, state.A2.pay_block);
r = await c.get('/api/plan');
check('the Plan page offers the plans again', r.data.current === null && r.data.plans.length === 3);
r = await c.get(`/dev/mail.json?to=${encodeURIComponent(a.email)}`);
check('the breeder got the plan ended email naming both puppies', r.data.some((m) => /Starter plan has ended/.test(m.subject) && /A2/.test(m.body || m.text || '') && /A4/.test(m.body || m.text || '')), r.data.map((m) => m.subject));
r = await c.post('/api/checkouts', { puppy_ids: [a.ids[1]] });
check('relisting opens the $14.99 checkout', r.status === 201, r.data);
r = await admin.get(`/api/breeders/${a.id}`);
check("Amber's breeder drawer shows the plan ended", r.data.plan.status === 'canceled' && r.data.plan.plan_key === null, r.data.plan);

// ---- a closed account's plan stops, so the card is not charged again
r = await b.c.post('/api/plan/checkout', { plan: 'plus' });
const bPath = new URL(r.data.url).pathname;
r = await b.c.req('POST', `${bPath}/pay`, new URLSearchParams({}), FORM);
await b.c.get(path_(r.location));
r = await b.c.get('/api/plan');
check('the other breeder is on Plus', r.data.current?.name === 'Plus' && r.data.current.stopping === false, r.data.current);
r = await b.c.post('/api/account/close', { reason: 'Plan test' });
check('that breeder asks to close the account', r.status < 300, r.data);
r = await admin.req('POST', `/api/breeders/${b.id}/close-request/resolve`, {});
check('Amber closes it, and the plan is set to stop at the end of the paid month', r.status === 200 && r.data.plan.stopping === true && r.data.plan.status === 'active', r.data.plan);

// ---- staff and strangers
r = await new Client(ADMIN).req('PUT', `/api/breeders/${a.id}/plan`, { premier_enabled: false }, { headers: { origin: 'https://elsewhere.test' } });
check('a plan setting from another origin is refused', r.status === 403 || r.status === 400, r.status);

console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
