// Subscription plans, the billing side (lib/plans.js): start, change, stop, a failed card, the plan
// ending, and Amber's settings, through the practice provider and the same event handler the Stripe
// webhook uses. In-memory database, no server:  node app/dev/plans-billing-test.mjs

import { d1, freshDb, addBreeder, addPuppy } from './plans-test.mjs';
import {
  planOverview, startPlan, finishPlanCheckout, changePlan, setPlanStopping, simPlans, planRow, canPublishWithoutCheckout, publishOnPlan,
  placeGuard, adminPlans, setPlanSettings, plansOn, syncSubscription,
} from '../lib/plans.js';
import { handleEvent, payability } from '../lib/payments.js';
import { settings } from '../lib/store.js';

let fails = 0, passes = 0;
function check(label, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${!ok && detail !== undefined ? `\n      ${JSON.stringify(detail)}` : ''}`);
  if (ok) passes += 1; else fails += 1;
}
const caught = async (fn) => { try { await fn(); return null; } catch (e) { return e; } };

const db = freshDb();
const env = { DB: d1(db), PAYMENTS_MODE: 'sim', EMAIL_MODE: 'log', PORTAL_ORIGIN: 'http://localhost:8817', EMAIL_REPLY_TO: 'info@puppy-connection.com' };
const ORIGIN = 'http://localhost:8817';
const T = '2026-12-24T12:00:00Z';
db.prepare("INSERT INTO people (email, name, role, added_at) VALUES ('amber@puppyconnection.test', 'Amber', 'owner', ?)").run(T);
const operator = { type: 'operator', email: 'amber@puppyconnection.test' };
const actor = { type: 'breeder', email: 'c@kennel.test' };
const pup = (id) => db.prepare('SELECT * FROM puppies WHERE id = ?').get(id);
const mail = (template) => db.prepare('SELECT COUNT(*) AS n FROM email_log WHERE template = ?').get(template).n;
const subject = (like) => db.prepare('SELECT COUNT(*) AS n FROM dev_mailbox WHERE subject LIKE ?').get(like).n;
let evt = 0;
const event = (type, object) => ({ id: `evt_test_${evt += 1}`, type, livemode: false, data: { object } });
const subOf = (row, status) => ({ id: row.stripe_subscription_id, status, livemode: false, cancel_at_period_end: !!row.cancel_at_period_end, metadata: { breeder_id: row.breeder_id },
  items: { data: [{ id: 'si_sim', price: { id: `price_sim_plan_${row.plan_key}` }, current_period_end: Math.floor(Date.now() / 1000) + 86400 * 20 }] } });
const invoice = (type, row, amount, status) => event(type, { id: `in_test_${evt + 1}`, livemode: false, amount_paid: amount, status_transitions: { paid_at: Math.floor(Date.now() / 1000) },
  parent: { type: 'subscription_details', subscription_details: { subscription: row.stripe_subscription_id } }, sim_subscription: subOf(row, status) });

addBreeder(db, 'c');
const breeder = { id: 'c', email: 'c@kennel.test', status: 'approved', business_name: 'C Kennel' };

// ---- what a breeder is shown
check('plans are on in the practice portal, and off on Stripe until the three prices are set',
  plansOn(env) && !plansOn({ PAYMENTS_MODE: 'stripe', STRIPE_PRICE_STARTER: 'price_1' }) && plansOn({ PAYMENTS_MODE: 'stripe', STRIPE_PRICE_STARTER: 'a', STRIPE_PRICE_PLUS: 'b', STRIPE_PRICE_PREMIER: 'c' }));
let P = await planOverview(env, breeder);
check('with no plan the page offers Starter and Plus only', P.current === null && P.plans.map((p) => p.name).join() === 'Starter,Plus' && !P.premier, P);
check('the page carries the single listing price and where to ask about more', P.fee_cents === 1499 && P.contact_email === 'info@puppy-connection.com', P);
let e = await caught(() => startPlan(env, breeder, 'premier', ORIGIN));
check('Premier is refused until Puppy Connection turns it on', e?.status === 403, e?.message);
e = await caught(() => startPlan(env, breeder, 'gold', ORIGIN));
check('an unknown plan is refused', e?.status === 400);

// ---- Amber's settings
let k = await setPlanSettings(env, 'c', { premier_enabled: true }, operator);
P = await planOverview(env, breeder);
check('Amber turns Premier on, and only then is it on the Plan page', k.premier_enabled && P.plans.map((p) => p.name).join() === 'Starter,Plus,Premier' && P.premier, P);
check('turning Premier on gives the kennel no plan', (await canPublishWithoutCheckout(env, 'c')).reason === 'no_plan');
await setPlanSettings(env, 'c', { premier_enabled: false }, operator);
check('and off again hides it', (await planOverview(env, breeder)).plans.length === 2);
e = await caught(() => setPlanSettings(env, 'c', { limit_override: -3 }, operator));
check('a limit below 1 is refused', e?.status === 400);
check('the setting is audited', db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'plan.settings' AND entity_id = 'c'").get().n === 2);

// ---- subscribe
const start = await startPlan(env, breeder, 'starter', ORIGIN);
const sessionId = start.url.split('/').pop();
check('choosing Starter opens a checkout', /\/sim\/plan\/cs_sim_/.test(start.url), start);
check('an unpaid checkout starts nothing', (await finishPlanCheckout(env, breeder, sessionId)) === 'unpaid' && !(await planRow(env, 'c'))?.status);
e = await caught(() => finishPlanCheckout(env, { ...breeder, id: 'someone-else' }, sessionId));
check("another kennel cannot finish this kennel's checkout", e?.status === 404);
const paidEvent = await simPlans.pay(env, sessionId);
let result = await handleEvent(env, paidEvent);
let row = await planRow(env, 'c');
check('paying starts the plan (checkout.session.completed)', result === 'starter active' && row.status === 'active' && row.plan_key === 'starter' && !!row.current_period_end && !!row.started_at, { result, row });
check('the same event twice changes nothing', (await handleEvent(env, paidEvent)) === 'duplicate');
check('the success page agrees with the webhook', /active/.test(await finishPlanCheckout(env, breeder, sessionId)));
check('the breeder gets one plan started email', mail('plan_started') === 1);
await handleEvent(env, invoice('invoice.paid', row, 4900, 'active'));
e = await caught(() => startPlan(env, breeder, 'plus', ORIGIN));
check('a second plan cannot be started beside the first', e?.status === 400);
P = await planOverview(env, breeder);
check('the Plan page shows Starter, up to 20, 0 of 20', P.current.name === 'Starter' && P.current.limit === 20 && P.current.in_use === 0 && P.current.price_cents === 4900 && !P.current.stopping, P.current);

// ---- list without a checkout, reach the limit
const single = addPuppy(db, 'c', { set: { payment_state: 'paid', publication_state: 'published' } });
const packaged = addPuppy(db, 'c', { set: { payment_state: 'comped', comp_basis: 'package', publication_state: 'published' } });
const twenty = Array.from({ length: 20 }, () => addPuppy(db, 'c'));
let out = await publishOnPlan(env, 'c', twenty, actor);
check('20 puppies list with no checkout', out.listed === 20 && out.in_use === 20, out);
check('no checkout row was made for them', db.prepare("SELECT COUNT(*) AS n FROM checkouts WHERE breeder_id = 'c'").get().n === 0);
const extra = addPuppy(db, 'c');
e = await caught(() => publishOnPlan(env, 'c', [extra], actor));
check('the 21st is refused at the limit', e?.status === 409 && e.extra.reason === 'at_limit');
const st = await settings(env);
check('and can be paid for as a single listing', (await payability(env, pup(extra), st, 1, null)) === null);

// ---- change plan
e = await caught(() => changePlan(env, breeder, 'premier'));
check('moving to Premier is refused while it is off for the kennel', e?.status === 403);
P = await changePlan(env, breeder, 'plus');
check('moving up to Plus takes effect at once, 20 of 50', P.current.name === 'Plus' && P.current.limit === 50 && P.current.in_use === 20 && P.current.room === 30, P.current);
out = await publishOnPlan(env, 'c', [extra], actor);
check('the extra puppy now lists on the plan', out.listed === 1 && out.in_use === 21, out);
e = await caught(() => changePlan(env, breeder, 'starter'));
check('moving down is refused while 21 are live', e?.status === 400 && /21 are live/.test(e.message), e?.message);
db.prepare("UPDATE puppies SET availability = 'placed' WHERE id = ?").run(extra);
P = await changePlan(env, breeder, 'starter');
check('with one placed, moving down to Starter works', P.current.name === 'Starter' && P.current.in_use === 20 && P.current.room === 0, P.current);
e = await caught(() => changePlan(env, breeder, 'starter'));
check('moving to the plan already held is refused', e?.status === 400);
row = await planRow(env, 'c');

// ---- a placed puppy coming back needs a place
e = await caught(() => placeGuard(env, pup(extra), 'available'));
check('a placed puppy cannot come back while every place is in use', e?.status === 409 && e.extra.reason === 'at_limit', e?.message);
check('and stays placed without a guard', (await placeGuard(env, pup(extra), 'placed')).stmts.length === 0);

// ---- a failed card
result = await handleEvent(env, invoice('invoice.payment_failed', row, 0, 'past_due'));
row = await planRow(env, 'c');
check('a failed card marks the plan past due', /payment failed/.test(result) && row.status === 'past_due' && !!row.past_due_since, { result, row });
check('every listing stays on the site', db.prepare("SELECT COUNT(*) AS n FROM puppies WHERE breeder_id = 'c' AND publication_state = 'published'").get().n === 23);
check('new plan listings are paused', (await canPublishWithoutCheckout(env, 'c')).reason === 'past_due');
let A = await adminPlans(env);
check('the admin shows the failed card before anything comes down', A.failed === 1 && A.kennels[0].breeder_id === 'c' && A.kennels[0].status === 'past_due' && A.kennels[0].in_use === 20, A.kennels[0]);
check('the owners are emailed once', subject('%A plan payment failed%') === 1);
await handleEvent(env, invoice('invoice.payment_failed', row, 0, 'past_due'));
check('a second failed try does not email again', subject('%A plan payment failed%') === 1);
e = await caught(() => changePlan(env, breeder, 'plus'));
check('the plan cannot be changed while the card is failing', e?.status === 400);
result = await handleEvent(env, invoice('invoice.paid', row, 4900, 'active'));
row = await planRow(env, 'c');
check('once paid the plan is active again', row.status === 'active' && row.past_due_since === null, row);

// ---- income
A = await adminPlans(env);
check('plan income by month counts each paid invoice once', A.months.length === 1 && A.months[0].income_cents === 9800 && A.months[0].kennels === 1, A.months);
check('the admin shows what plans bring in a month', A.monthly_cents === 4900 && A.kennels[0].plan_name === 'Starter' && A.kennels[0].limit === 20, A);

// ---- stop and keep
P = await setPlanStopping(env, breeder, true);
check('stopping keeps the plan until the end of the paid month', P.current.stopping && P.current.status === 'active' && P.current.in_use === 20, P.current);
check('a plan that is stopping still lists', (await canPublishWithoutCheckout(env, 'c')).reason === 'at_limit');
check('a stopping plan is left out of the monthly figure', (await adminPlans(env)).monthly_cents === 0);
P = await setPlanStopping(env, breeder, false);
check('Keep my plan undoes it', !P.current.stopping);
await setPlanStopping(env, breeder, true);
row = await planRow(env, 'c');

// ---- the plan ends
result = await handleEvent(env, event('customer.subscription.deleted', { ...subOf(row, 'canceled'), id: 'sub_older' }));
check('an older subscription ending is ignored', /ignored/.test(result) && (await planRow(env, 'c')).status === 'active', result);
result = await handleEvent(env, event('customer.subscription.deleted', subOf(row, 'canceled')));
row = await planRow(env, 'c');
check('at the end of the paid month the plan ends', result === 'ended, 20 off the site' && row.status === 'canceled' && !!row.ended_at, { result, row });
check('its 20 available puppies come off the site', twenty.every((id) => pup(id).publication_state === 'expired' && pup(id).payment_state === 'unpaid' && pup(id).plan_listed === 0));
check('the single listing already paid for stays up', pup(single).publication_state === 'published' && pup(single).payment_state === 'paid');
check('the package listing is untouched', pup(packaged).publication_state === 'published' && pup(packaged).payment_state === 'comped' && pup(packaged).comp_basis === 'package');
check('the placed puppy stays on the site as placed', pup(extra).publication_state === 'published' && pup(extra).availability === 'placed');
check('each one can be relisted at the single listing price', (await payability(env, pup(twenty[0]), st, 1, null)) === null);
check('the breeder is told, and the owners', mail('plan_ended') === 1 && subject('%A plan ended%') === 1);
check('the kennel has no plan now', (await canPublishWithoutCheckout(env, 'c')).reason === 'no_plan' && (await planOverview(env, breeder)).current === null);
check('the same ending twice takes nothing more down', (await syncSubscription(env, subOf({ ...row, plan_key: 'starter' }, 'canceled'), 'test')) === 'starter canceled' && mail('plan_ended') === 1 && pup(single).publication_state === 'published');
const guard = await placeGuard(env, pup(extra), 'available');
check('a placed plan puppy made available after the plan ended comes off the site', guard.stmts.length === 2 && /plan that has ended/.test(guard.message), guard.message);
await env.DB.batch([env.DB.prepare("UPDATE puppies SET availability = 'available' WHERE id = ?").bind(extra), ...guard.stmts]);
check('and can be listed again for $14.99', pup(extra).publication_state === 'expired' && pup(extra).plan_listed === 0 && (await payability(env, pup(extra), st, 1, null)) === null);

// ---- start again
const again = await startPlan(env, breeder, 'plus', ORIGIN);
await handleEvent(env, await simPlans.pay(env, again.url.split('/').pop()));
row = await planRow(env, 'c');
check('a kennel can start a plan again after one ended', row.status === 'active' && row.plan_key === 'plus' && row.ended_at === null && row.cancel_at_period_end === 0, row);

// ---- single listings still work as before
const paidSession = await handleEvent(env, event('charge.dispute.closed', { id: 'dp_none', payment_intent: 'pi_none', status: 'won' })).catch((x) => x);
check('an event that is not about a plan still goes to the listing handler', typeof paidSession === 'string', String(paidSession));

console.log(`\n${passes} passed, ${fails} failed`);
process.exit(fails ? 1 : 0);
