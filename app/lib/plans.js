// Subscription plans (Amber, 2026-12-24, migrations/0129). A kennel on a plan lists puppies with no
// checkout while it has room under the plan's limit of puppies live at once.
//
// This file owns the answer to "can this kennel publish without a checkout" and the publish that
// follows it. Automated listing (the Teapup and Sweet Puppy Paws editor) calls the two functions
// below and nothing else on the publish and payment path:
//
//   canPublishWithoutCheckout(env, breederId, count = 1)   asks, changes nothing
//   publishOnPlan(env, breederId, puppyIds, actor)         publishes, or throws with the reason
//
// A place is used by a published puppy that was listed on the plan and is not placed. A single
// listing paid at $14.99 and a listing covered by a package (payment_state comped) take no place.

import { now, ulid, bad, notFound, forbidden, HttpError } from './util.js';
import { settings, auditStmt, dirtyStmt } from './store.js';
import { payability, stripeApi } from './payments.js';
import { listWithoutPayment } from './listing.js';
import { sendMail, alertOps } from './mail.js';

/** Amber's plans, in her words. Premier is never advertised and shows only where she turned it on. */
export const PLANS = [
  { key: 'starter', name: 'Starter', limit: 20, price_cents: 4900, public: true },
  { key: 'plus', name: 'Plus', limit: 50, price_cents: 9900, public: true },
  { key: 'premier', name: 'Premier', limit: 100, price_cents: 18900, public: false },
];
export const planByKey = (key) => PLANS.find((p) => p.key === key) || null;

/** The SQL test for a puppy that uses a place, on a puppies row aliased or not. */
export const USES_PLACE = "plan_listed = 1 AND publication_state = 'published' AND availability != 'placed'";

export async function planRow(env, breederId) {
  return env.DB.prepare('SELECT * FROM breeder_plans WHERE breeder_id = ?').bind(breederId).first();
}

/**
 * Whether Puppy Connection lists this kennel's puppies free (Alex, 2026-12-29, migrations/0137). Only an
 * owner turns it on, in the kennel's Plan panel, and it is off for every kennel until one does.
 */
export async function listsFree(env, breederId) {
  const row = await planRow(env, breederId);
  return !!(row && row.list_free);
}

export async function placesInUse(env, breederId) {
  return (await env.DB.prepare(`SELECT COUNT(*) AS n FROM puppies WHERE breeder_id = ? AND ${USES_PLACE}`).bind(breederId).first()).n;
}

/**
 * Whether a kennel can publish `count` more puppies right now without a checkout.
 *
 * Returns { ok, reason, plan, limit, in_use, room }.
 *   ok      true only when the kennel is approved, its plan is active and in_use + count <= limit
 *   reason  null when ok, else 'no_plan', 'at_limit', 'past_due' or 'not_approved'
 *   plan    null, or { key, name, limit } with limit being Amber's own limit where she set one
 *   room    places left, 0 with no plan
 * It reads only, and a kennel with no plan gets an answer, never an error.
 */
export async function canPublishWithoutCheckout(env, breederId, count = 1) {
  const n = Math.max(1, Math.floor(Number(count) || 1));
  const b = await env.DB.prepare('SELECT status FROM breeders WHERE id = ?').bind(breederId).first();
  const row = b ? await planRow(env, breederId) : null;
  const def = row && row.status && row.status !== 'canceled' ? planByKey(row.plan_key) : null;
  if (!def) return { ok: false, reason: b && b.status !== 'approved' ? 'not_approved' : 'no_plan', plan: null, limit: null, in_use: 0, room: 0 };
  const limit = row.limit_override || def.limit;
  const inUse = await placesInUse(env, breederId);
  const room = Math.max(0, limit - inUse);
  const plan = { key: def.key, name: def.name, limit };
  let reason = null;
  if (b.status !== 'approved') reason = 'not_approved';
  else if (row.status === 'past_due') reason = 'past_due';
  else if (inUse + n > limit) reason = 'at_limit';
  return { ok: !reason, reason, plan, limit, in_use: inUse, room };
}

const WHY = {
  no_plan: 'This kennel has no plan, so each puppy is listed with a single listing.',
  at_limit: 'Every place on the plan is in use.',
  past_due: 'The last plan payment did not go through, so new plan listings are paused until the card is updated.',
  not_approved: 'This kennel is not approved yet.',
};

/** The named puppies of this kennel that can go live now, held to the paid listing's readiness rules. One already live is left out. */
async function readyToList(env, breederId, puppyIds) {
  if (!Array.isArray(puppyIds) || !puppyIds.length) throw bad('Choose at least one puppy.');
  const ids = [...new Set(puppyIds.map(String))];
  if (ids.length > 100) throw bad('Up to 100 puppies can be listed at once.');
  const s = await settings(env);
  const t = now();

  const todo = [];
  const problems = [];
  for (const id of ids) {
    const pup = await env.DB.prepare('SELECT * FROM puppies WHERE id = ?').bind(id).first();
    if (!pup || pup.breeder_id !== breederId) throw notFound();
    if (pup.publication_state === 'published') continue;
    const photos = (await env.DB.prepare("SELECT COUNT(*) AS n FROM photos WHERE puppy_id = ? AND (quality IS NULL OR quality IN ('pass','pending'))").bind(id).first()).n;
    const hold = await env.DB.prepare('SELECT checkout_id FROM puppy_holds WHERE puppy_id = ? AND expires_at > ?').bind(id, t).first();
    const why = await payability(env, pup, s, photos, hold?.checkout_id);
    if (why) problems.push({ puppy: pup.name, reason: why }); else todo.push(pup);
  }
  if (problems.length) throw bad('Some puppies cannot be listed yet.', { problems });
  return { todo, t };
}

/**
 * Publish puppies free, for a kennel whose listings Puppy Connection gives away. The same readiness rules
 * as publishOnPlan, recorded as a free listing (lib/listing.js), so it takes no place on a plan.
 */
export async function publishFree(env, breederId, puppyIds, actor) {
  if (!(await listsFree(env, breederId))) throw new HttpError(409, 'Puppy Connection does not list this kennel\u2019s puppies free.');
  const { todo } = await readyToList(env, breederId, puppyIds);
  if (todo.length) await listWithoutPayment(env, todo.map((p) => p.id), actor, 'free', breederId);
  return { listed: todo.length, ids: todo.map((p) => p.id), free: true };
}

/**
 * Publish puppies under the kennel's plan, with no checkout. actor is { type, email } for the audit.
 *
 * Returns { listed, ids, in_use, limit }. A puppy that is already live is left as it is and not
 * counted. The readiness rules are the paid listing's (a name, a price, enough photos, not in an
 * open checkout), and a puppy that fails them throws 400 with { problems } as createCheckout does.
 * No room throws 409 with { reason } from canPublishWithoutCheckout, and nothing is published.
 * Each write is guarded on the limit as well, so two calls at once cannot go over it. In that
 * race `listed` is lower than asked and `ids` names the puppies that went live.
 */
export async function publishOnPlan(env, breederId, puppyIds, actor) {
  const { todo, t } = await readyToList(env, breederId, puppyIds);
  const can = await canPublishWithoutCheckout(env, breederId, Math.max(1, todo.length));
  if (!todo.length) return { listed: 0, ids: [], in_use: can.in_use, limit: can.limit };
  if (!can.ok) throw new HttpError(409, WHY[can.reason], { reason: can.reason, plan: can.plan, in_use: can.in_use, limit: can.limit, room: can.room });

  // A placed puppy stays on the site and takes no place, so it is not held to the limit.
  const res = await env.DB.batch(todo.map((p) => env.DB.prepare(
    `UPDATE puppies
        SET payment_state = 'paid', plan_listed = 1, publication_state = 'published',
            published_at = COALESCE(published_at, ?), expires_at = NULL, expiry_warned_at = NULL,
            version = version + 1, updated_at = ?,
            -- Workplan A12. Listing starts the photo clock, as a payment does.
            last_photo_at = ?,
            inactive_at = CASE WHEN inactive_stage = 'removed' THEN NULL ELSE inactive_at END,
            stage_at = CASE WHEN inactive_stage = 'removed' THEN NULL ELSE stage_at END,
            inactive_stage = CASE WHEN inactive_stage = 'removed' THEN NULL ELSE inactive_stage END
      WHERE id = ? AND breeder_id = ? AND publication_state IN ('draft','expired')
        AND (availability = 'placed'
             OR (SELECT COUNT(*) FROM puppies q WHERE q.breeder_id = ? AND q.plan_listed = 1
                    AND q.publication_state = 'published' AND q.availability != 'placed') < ?)`,
  ).bind(t, t, t, p.id, breederId, breederId, can.limit)));
  // meta.changes counts the placed_at trigger's rows too, so a landed write is 1 or more.
  const done = todo.filter((_, i) => res[i].meta.changes >= 1);
  if (done.length) {
    await env.DB.batch([
      ...done.map((p) => auditStmt(env, actor.type, actor.email, 'puppy.plan_list', 'puppy', p.id,
        { payment_state: p.payment_state, publication_state: p.publication_state }, { breeder_id: breederId, plan: can.plan.key })),
      dirtyStmt(env),
    ]);
  }
  return { listed: done.length, ids: done.map((p) => p.id), in_use: await placesInUse(env, breederId), limit: can.limit };
}

/**
 * A placed puppy takes no place, so making one available again needs a place. Call it before changing
 * a puppy's availability, with the row as it is now. It throws 409 when the plan is full or its card
 * is failing. When the plan has ended it returns the statements that take the puppy off the site, to
 * run after the change, and the message to show, because a plan that is over cannot list it.
 */
export async function placeGuard(env, before, availability) {
  if (!before.plan_listed || before.publication_state !== 'published' || before.availability !== 'placed' || availability === 'placed') return { stmts: [], message: null };
  const can = await canPublishWithoutCheckout(env, before.breeder_id);
  if (can.ok) return { stmts: [], message: null };
  if (can.reason !== 'no_plan') {
    throw new HttpError(409, can.reason === 'at_limit'
      ? `Every place on your ${can.plan.name} plan is in use (${can.in_use} of ${can.limit}). Mark another puppy placed or move up a plan, then make ${before.name} available again.`
      : WHY[can.reason], { reason: can.reason });
  }
  const fee = `$${((await settings(env)).feeCents / 100).toFixed(2)}`;
  return {
    stmts: [env.DB.prepare("UPDATE puppies SET publication_state = 'expired', payment_state = 'unpaid', plan_listed = 0 WHERE id = ?").bind(before.id), dirtyStmt(env)],
    message: `${before.name} was listed on a plan that has ended, so it is off the site for now. List it again for ${fee} or start a plan.`,
  };
}

// ---------------------------------------------------------------- the plan itself (billing)
//
// A plan is a Stripe subscription on Amber's account, started through Stripe Checkout in subscription
// mode. breeder_plans follows the subscription: every change is read back from Stripe and written by
// syncSubscription, whether it came from this portal, a webhook or the Stripe Dashboard.
//
// PAYMENTS_MODE sim keeps the practice checkout: the subscription Stripe would hold is built from the
// breeder_plans row, so every flow runs locally with no account.

const DAY = 86400;
const secs = () => Math.floor(Date.now() / 1000);
const iso = (s) => (s ? now(new Date(s * 1000)) : null);

/** The Stripe price of each plan. Plans are off until all three are set (sim needs none). */
export function planPrices(env) {
  if (env.PAYMENTS_MODE === 'sim') return { starter: 'price_sim_plan_starter', plus: 'price_sim_plan_plus', premier: 'price_sim_plan_premier' };
  return { starter: env.STRIPE_PRICE_STARTER, plus: env.STRIPE_PRICE_PLUS, premier: env.STRIPE_PRICE_PREMIER };
}
export function plansOn(env) {
  if (env.PAYMENTS_MODE === 'sim') return true;
  const p = planPrices(env);
  return env.PAYMENTS_MODE === 'stripe' && !!(p.starter && p.plus && p.premier);
}
function needPlansOn(env) { if (!plansOn(env)) throw new HttpError(503, 'Plans are not open yet.'); }
const keyForPrice = (env, priceId) => Object.entries(planPrices(env)).find(([, id]) => id && id === priceId)?.[0] || null;
const livemode = (env) => env.PAYMENTS_MODE === 'stripe' && env.STRIPE_MODE === 'live';
const refFor = (breederId, key) => `plan:${breederId}:${key}`;

function simSub(breederId, key, o = {}) {
  return {
    id: `sub_sim_${breederId}`, object: 'subscription', livemode: false, status: o.status || 'active',
    cancel_at_period_end: !!o.cancel_at_period_end, metadata: { breeder_id: breederId },
    items: { data: [{ id: 'si_sim', price: { id: `price_sim_plan_${key}` }, current_period_end: o.period_end || secs() + 30 * DAY }] },
  };
}
async function simSubFromRow(env, subId) {
  const row = await env.DB.prepare('SELECT * FROM breeder_plans WHERE stripe_subscription_id = ?').bind(subId).first();
  if (!row) throw new HttpError(404, 'No such subscription.');
  return simSub(row.breeder_id, row.plan_key, { status: row.status, cancel_at_period_end: row.cancel_at_period_end,
    period_end: row.current_period_end ? Math.floor(new Date(row.current_period_end).getTime() / 1000) : undefined });
}

const simBilling = {
  async createSession(env, o) {
    const id = `cs_sim_${ulid()}`;
    await env.DB.prepare(
      `INSERT INTO sim_sessions (id, status, payment_status, client_reference_id, price_id, quantity, unit_amount,
         amount_total, currency, customer_email, success_url, cancel_url, created, expires_at)
       VALUES (?, 'open', 'unpaid', ?, ?, 1, ?, ?, 'usd', ?, ?, ?, ?, ?)`,
    ).bind(id, refFor(o.breeder.id, o.plan.key), o.priceId, o.plan.price_cents, o.plan.price_cents, o.breeder.email,
      `${o.origin}/plan/success?session_id={CHECKOUT_SESSION_ID}`, `${o.origin}/#/plan?canceled=1`, secs(), secs() + 3600).run();
    return { url: `${o.origin}/sim/plan/${id}` };
  },
  async retrieveSession(env, id) {
    const r = await env.DB.prepare("SELECT * FROM sim_sessions WHERE id = ? AND client_reference_id LIKE 'plan:%'").bind(id).first();
    if (!r) throw new HttpError(404, 'No such checkout session.');
    const [, breederId, key] = r.client_reference_id.split(':');
    return { id: r.id, mode: 'subscription', livemode: false, status: r.status, payment_status: r.payment_status,
      client_reference_id: r.client_reference_id, amount_total: r.amount_total, customer_email: r.customer_email,
      success_url: r.success_url, cancel_url: r.cancel_url, subscription: r.status === 'complete' ? simSub(breederId, key) : null };
  },
  /** The practice card payment for a plan. Returns the checkout.session.completed event Stripe would send. */
  async pay(env, id) {
    const r = await env.DB.prepare("UPDATE sim_sessions SET status = 'complete', payment_status = 'paid' WHERE id = ? AND status = 'open' AND expires_at > ?")
      .bind(id, secs()).run();
    if (r.meta.changes !== 1) throw new HttpError(409, 'This checkout is no longer open.');
    return { id: `evt_sim_${ulid()}`, type: 'checkout.session.completed', livemode: false, data: { object: await this.retrieveSession(env, id) } };
  },
  retrieveSubscription: (env, id) => simSubFromRow(env, id),
  async updateSubscription(env, id, params) {
    const sub = await simSubFromRow(env, id);
    if (params.cancel_at_period_end != null) sub.cancel_at_period_end = !!params.cancel_at_period_end;
    if (params.items) sub.items.data[0].price.id = params.items[0].price;
    return sub;
  },
  async portalUrl() { throw bad('This is the practice portal, so there is no card to update.'); },
};

const stripeBilling = {
  async createSession(env, o) {
    const customer = await stripeApi.ensureCustomer(env, o.breeder);
    const s = await stripeApi.call(env, 'POST', '/checkout/sessions', {
      mode: 'subscription',
      line_items: [{ price: o.priceId, quantity: 1 }],
      customer,
      client_reference_id: refFor(o.breeder.id, o.plan.key),
      metadata: { breeder_id: o.breeder.id, plan_key: o.plan.key },
      subscription_data: { metadata: { breeder_id: o.breeder.id }, description: `${o.plan.name} plan, up to ${o.plan.limit} puppies, Puppy Connection` },
      success_url: `${o.origin}/plan/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${o.origin}/#/plan?canceled=1`,
    });
    return { url: s.url };
  },
  retrieveSession: (env, id) => stripeApi.call(env, 'GET', `/checkout/sessions/${encodeURIComponent(id)}`, { expand: ['subscription'] }),
  retrieveSubscription: (env, id) => stripeApi.call(env, 'GET', `/subscriptions/${encodeURIComponent(id)}`),
  updateSubscription: (env, id, params) => stripeApi.call(env, 'POST', `/subscriptions/${encodeURIComponent(id)}`, params),
  /** Stripe's own page for the card and past invoices. Stopping and changing plan stay on the Plan page. */
  async portalUrl(env, breeder, origin) {
    if (!breeder.stripe_customer_id) throw bad('There is no card on file yet.');
    const key = `stripe_portal_config_${livemode(env) ? 'live' : 'test'}`;
    let config = (await env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first())?.value;
    if (!config) {
      const c = await stripeApi.call(env, 'POST', '/billing_portal/configurations', {
        name: 'Puppy Connection plan card',
        business_profile: { headline: 'Update the card for your Puppy Connection plan' },
        features: { payment_method_update: { enabled: true }, invoice_history: { enabled: true },
          subscription_cancel: { enabled: false }, subscription_update: { enabled: false } },
      });
      config = c.id;
      await env.DB.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(key, config).run();
    }
    const s = await stripeApi.call(env, 'POST', '/billing_portal/sessions', { customer: breeder.stripe_customer_id, configuration: config, return_url: `${origin}/#/plan` });
    return s.url;
  },
};
const billing = (env) => (env.PAYMENTS_MODE === 'sim' ? simBilling : stripeBilling);
export const simPlans = simBilling;

const STATUS = { active: 'active', trialing: 'active', past_due: 'past_due', unpaid: 'past_due', paused: 'past_due', canceled: 'canceled', incomplete_expired: 'canceled' };

/**
 * Write what Stripe says about a subscription into breeder_plans, and act on what changed. The one
 * path for every plan change. When a plan ends, its plan-listed puppies that are still available come
 * off the site and can be relisted with a single listing. Single listings and package listings stay.
 */
export async function syncSubscription(env, sub, source, ctx) {
  const status = STATUS[sub.status];
  if (!status) return `ignored: ${sub.status}`;
  let row = await env.DB.prepare('SELECT * FROM breeder_plans WHERE stripe_subscription_id = ?').bind(sub.id).first();
  const breederId = row?.breeder_id || sub.metadata?.breeder_id;
  const b = breederId ? await env.DB.prepare('SELECT id, email FROM breeders WHERE id = ?').bind(breederId).first() : null;
  if (!b) {
    if (status !== 'canceled') await alertOps(env, 'A plan for an unknown kennel', `Subscription ${sub.id} names no kennel in the database. Nothing was changed.`);
    return 'unknown kennel';
  }
  row = row || await planRow(env, b.id);
  const mine = row?.stripe_subscription_id === sub.id;
  if (row?.stripe_subscription_id && !mine) {
    // An older subscription ending must never take down the listings of the current one.
    if (status === 'canceled') return 'ignored: not the current plan';
    if (row.status && row.status !== 'canceled') {
      await alertOps(env, 'A kennel has two plans', `Kennel ${b.id} already has plan subscription ${row.stripe_subscription_id}, and Stripe now reports ${sub.id} as well. The first one is kept. Cancel the extra one in Stripe.`);
      return 'ignored: second subscription';
    }
  }
  if (!row?.stripe_subscription_id && status === 'canceled') return 'ignored: never started';
  const item = sub.items?.data?.[0] || {};
  const key = keyForPrice(env, item.price?.id) || (status === 'canceled' ? row?.plan_key : null);
  if (!key) {
    await alertOps(env, 'A plan with an unknown price', `Subscription ${sub.id} for kennel ${b.id} is on price ${item.price?.id}, which is not Starter, Plus or Premier. Nothing was changed.`);
    return 'unknown price';
  }
  const t = now();
  const before = row ? { plan_key: row.plan_key, status: row.status, cancel_at_period_end: row.cancel_at_period_end } : null;
  const periodEnd = iso(item.current_period_end ?? sub.current_period_end) || row?.current_period_end || null;
  const stopping = sub.cancel_at_period_end ? 1 : 0;
  const ending = status === 'canceled' && row?.status !== 'canceled';
  const changed = !before || before.plan_key !== key || before.status !== status || before.cancel_at_period_end !== stopping;
  const stmts = [env.DB.prepare(
    `INSERT INTO breeder_plans (breeder_id, plan_key, status, stripe_subscription_id, livemode, current_period_end, cancel_at_period_end,
        past_due_since, started_at, ended_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (breeder_id) DO UPDATE SET plan_key = excluded.plan_key, status = excluded.status,
        stripe_subscription_id = excluded.stripe_subscription_id, livemode = excluded.livemode,
        current_period_end = excluded.current_period_end, cancel_at_period_end = excluded.cancel_at_period_end,
        past_due_since = CASE WHEN excluded.status = 'past_due' THEN COALESCE(breeder_plans.past_due_since, excluded.past_due_since) ELSE NULL END,
        started_at = CASE WHEN breeder_plans.stripe_subscription_id IS excluded.stripe_subscription_id THEN COALESCE(breeder_plans.started_at, excluded.started_at) ELSE excluded.started_at END,
        ended_at = excluded.ended_at, updated_at = excluded.updated_at`,
  ).bind(b.id, key, status, sub.id, sub.livemode ? 1 : 0, periodEnd, stopping, status === 'past_due' ? t : null, t, status === 'canceled' ? t : null, t)];
  if (changed) stmts.push(auditStmt(env, 'stripe', source, 'plan.update', 'breeder', b.id, before, { plan_key: key, status, cancel_at_period_end: stopping, subscription: sub.id }));
  let names = [];
  if (ending) {
    names = (await env.DB.prepare(`SELECT name FROM puppies WHERE breeder_id = ? AND ${USES_PLACE} ORDER BY name`).bind(b.id).all()).results.map((r) => r.name);
    stmts.push(
      env.DB.prepare(
        `UPDATE puppies SET publication_state = 'expired', payment_state = 'unpaid', plan_listed = 0, expires_at = NULL,
                updated_at = ?, version = version + 1
          WHERE breeder_id = ? AND ${USES_PLACE}`,
      ).bind(t, b.id),
      dirtyStmt(env),
    );
  }
  await env.DB.batch(stmts);

  const def = planByKey(key);
  const after = (async () => {
    const portalUrl = env.PORTAL_ORIGIN || '';
    if (ending) {
      await sendMail(env, b.email, 'plan_ended', { plan: def.name, names, feeCents: (await settings(env)).feeCents, portalUrl });
      await alertOps(env, 'A plan ended', `Kennel ${b.email} is no longer on ${def.name}. ${names.length} plan listing(s) came off the site. Single listings and package listings stay up.`);
    } else if (status === 'past_due' && row?.status !== 'past_due') {
      await alertOps(env, 'A plan payment failed', `The card for ${b.email} (${def.name}, up to ${def.limit} puppies) did not go through. Stripe retries it and emails the breeder. Their listings stay up, and new plan listings are paused until it is paid. The Plans screen in the admin shows it.`);
    } else if (status === 'active' && (!row?.status || row.status === 'canceled' || !mine)) {
      await sendMail(env, b.email, 'plan_started', { plan: def.name, limit: def.limit, priceCents: def.price_cents, portalUrl });
    }
  })().catch((e) => console.error('post-plan work failed', e));
  if (ctx?.waitUntil) ctx.waitUntil(after); else await after;
  return ending ? `ended, ${names.length} off the site` : `${key} ${status}`;
}

const invoiceSub = (inv) => (inv.parent?.type === 'subscription_details' ? inv.parent.subscription_details?.subscription : null) || inv.subscription || null;
const idOf = (x) => (x && typeof x === 'object' ? x.id : x) || null;

/**
 * The plan side of a verified Stripe event. Returns a short result, or null when the event is not about
 * a plan, so lib/payments.js handles it as before.
 */
export async function handlePlanEvent(env, event, ctx) {
  const obj = event.data?.object || {};
  const p = billing(env);
  switch (event.type) {
    case 'checkout.session.completed': {
      if (obj.mode !== 'subscription') return null;
      const sub = obj.subscription && typeof obj.subscription === 'object' ? obj.subscription : await p.retrieveSubscription(env, idOf(obj.subscription));
      return syncSubscription(env, sub, 'webhook', ctx);
    }
    case 'checkout.session.expired':
    case 'checkout.session.async_payment_failed':
      return obj.mode === 'subscription' ? 'plan checkout not finished' : null;
    case 'customer.subscription.created':
    case 'customer.subscription.updated':
      // Events can arrive out of order, so the current state is read from Stripe (the practice event carries it).
      return syncSubscription(env, env.PAYMENTS_MODE === 'sim' ? obj : await p.retrieveSubscription(env, obj.id), 'webhook', ctx);
    case 'customer.subscription.deleted':
      return syncSubscription(env, { ...obj, status: 'canceled' }, 'webhook', ctx);
    case 'invoice.paid':
    case 'invoice.payment_failed': {
      const subId = idOf(invoiceSub(obj));
      if (!subId) return null;
      const out = await syncSubscription(env, env.PAYMENTS_MODE === 'sim' ? obj.sim_subscription : await p.retrieveSubscription(env, subId), 'webhook', ctx);
      if (event.type === 'invoice.payment_failed') return `payment failed: ${out}`;
      const row = await env.DB.prepare('SELECT breeder_id, plan_key FROM breeder_plans WHERE stripe_subscription_id = ?').bind(subId).first();
      if (row && obj.amount_paid > 0) {
        await env.DB.prepare('INSERT OR IGNORE INTO plan_invoices (stripe_invoice_id, breeder_id, plan_key, amount_cents, livemode, paid_at) VALUES (?, ?, ?, ?, ?, ?)')
          .bind(obj.id, row.breeder_id, row.plan_key, obj.amount_paid, obj.livemode ? 1 : 0, iso(obj.status_transitions?.paid_at) || now()).run();
      }
      return `invoice paid: ${out}`;
    }
    default:
      return null;
  }
}

/** What the Plan page shows. Premier is in the list only where Amber turned it on for this kennel. */
export async function planOverview(env, breeder) {
  const s = await settings(env);
  const row = await planRow(env, breeder.id);
  const can = await canPublishWithoutCheckout(env, breeder.id);
  const premier = !!row?.premier_enabled || (row?.plan_key === 'premier' && row.status !== 'canceled');
  const cur = can.plan ? {
    ...can.plan, price_cents: planByKey(can.plan.key).price_cents, status: row.status, in_use: can.in_use, room: can.room,
    current_period_end: row.current_period_end, stopping: !!row.cancel_at_period_end, past_due_since: row.past_due_since,
  } : null;
  return {
    on: plansOn(env), practice: env.PAYMENTS_MODE === 'sim', fee_cents: s.feeCents,
    plans: PLANS.filter((p) => p.public || premier).map(({ key, name, limit, price_cents }) => ({ key, name, limit, price_cents })),
    current: cur, premier, contact_email: env.EMAIL_REPLY_TO || env.NOTICE_TO || null,
  };
}

function pickPlan(row, key) {
  const def = planByKey(String(key || ''));
  if (!def) throw bad('Choose Starter or Plus.');
  if (!def.public && !row?.premier_enabled) throw forbidden('That plan is not open to this kennel.');
  return def;
}

/** Start a plan: a Stripe Checkout page in subscription mode. Returns { url }. */
export async function startPlan(env, breeder, key, origin) {
  needPlansOn(env);
  const row = await planRow(env, breeder.id);
  if (row?.status && row.status !== 'canceled') throw bad('This kennel already has a plan. Change it on the Plan page.');
  const plan = pickPlan(row, key);
  return billing(env).createSession(env, { breeder, plan, priceId: planPrices(env)[plan.key], origin });
}

/** The page Stripe returns to. It reads the subscription itself, so a slow webhook leaves nobody waiting. */
export async function finishPlanCheckout(env, breeder, sessionId, ctx) {
  const s = await billing(env).retrieveSession(env, sessionId);
  if (!String(s.client_reference_id || '').startsWith(`plan:${breeder.id}:`)) throw notFound();
  if (!s.subscription) return 'unpaid';
  const sub = typeof s.subscription === 'object' ? s.subscription : await billing(env).retrieveSubscription(env, s.subscription);
  return syncSubscription(env, { ...sub, metadata: { breeder_id: breeder.id, ...(sub.metadata || {}) } }, 'success_page', ctx);
}

async function activeRow(env, breederId) {
  const row = await planRow(env, breederId);
  if (!row?.status || row.status === 'canceled') throw bad('This kennel has no plan.');
  return row;
}

/**
 * Move to another plan. Moving up charges the difference for the rest of the month now, and nothing
 * changes if that card payment fails. Moving down is refused while more puppies are live than the
 * smaller plan allows.
 */
export async function changePlan(env, breeder, key, ctx) {
  needPlansOn(env);
  const row = await activeRow(env, breeder.id);
  if (row.status === 'past_due') throw bad('The last plan payment did not go through. Update the card first, then change plan.');
  const plan = pickPlan(row, key);
  if (plan.key === row.plan_key) throw bad(`This kennel is already on ${plan.name}.`);
  const up = plan.limit > planByKey(row.plan_key).limit;
  const inUse = await placesInUse(env, breeder.id);
  if (!up && !row.limit_override && inUse > plan.limit) {
    throw bad(`${plan.name} lists up to ${plan.limit} puppies and ${inUse} are live on your plan. Mark ${inUse - plan.limit} placed, or remove them, before moving down.`);
  }
  const p = billing(env);
  const cur = await p.retrieveSubscription(env, row.stripe_subscription_id);
  const sub = await p.updateSubscription(env, row.stripe_subscription_id, {
    items: [{ id: cur.items.data[0].id, price: planPrices(env)[plan.key] }],
    cancel_at_period_end: false,
    ...(up ? { proration_behavior: 'always_invoice', payment_behavior: 'error_if_incomplete' } : { proration_behavior: 'create_prorations' }),
  });
  await syncSubscription(env, sub, 'portal', ctx);
  return planOverview(env, breeder);
}

/** Stop the plan at the end of the month already paid for, or keep it after all. */
export async function setPlanStopping(env, breeder, stop, ctx) {
  needPlansOn(env);
  const row = await activeRow(env, breeder.id);
  const sub = await billing(env).updateSubscription(env, row.stripe_subscription_id, { cancel_at_period_end: !!stop });
  await syncSubscription(env, sub, 'portal', ctx);
  return planOverview(env, breeder);
}

export async function planCardUrl(env, breeder, origin) {
  needPlansOn(env);
  await activeRow(env, breeder.id);
  return billing(env).portalUrl(env, breeder, origin);
}

/** The 15-minute run. A plan whose paid month ended with no word from Stripe is read again, in case a webhook was lost. */
export async function reconcilePlans(env) {
  if (env.PAYMENTS_MODE !== 'stripe' || !plansOn(env)) return 0;
  const { results } = await env.DB.prepare(
    "SELECT stripe_subscription_id FROM breeder_plans WHERE status IN ('active','past_due') AND current_period_end < ? ORDER BY current_period_end LIMIT 10",
  ).bind(now(new Date(Date.now() - 6 * 3600 * 1000))).all();
  for (const r of results) await syncSubscription(env, await stripeBilling.retrieveSubscription(env, r.stripe_subscription_id), 'reconcile');
  return results.length;
}

// ---------------------------------------------------------------- Amber's side

/** Every kennel with a plan or a setting of Amber's, and plan income by month. */
export async function adminPlans(env) {
  const { results: kennels } = await env.DB.prepare(
    `SELECT bp.*, b.email, b.status AS breeder_status, p.business_name,
            (SELECT COUNT(*) FROM puppies u WHERE u.breeder_id = bp.breeder_id AND u.plan_listed = 1 AND u.publication_state = 'published' AND u.availability != 'placed') AS in_use
       FROM breeder_plans bp JOIN breeders b ON b.id = bp.breeder_id LEFT JOIN breeder_profiles p ON p.breeder_id = b.id
      ORDER BY (bp.status = 'past_due') DESC, (bp.status = 'active') DESC, p.business_name`,
  ).all();
  const live = livemode(env) ? 1 : 0;
  const { results: months } = await env.DB.prepare(
    `SELECT substr(paid_at, 1, 7) AS month, plan_key, COUNT(DISTINCT breeder_id) AS kennels, SUM(amount_cents) AS income_cents
       FROM plan_invoices WHERE livemode = ? GROUP BY 1, 2 ORDER BY 1 DESC, 2`,
  ).bind(live).all();
  const rows = kennels.map((k) => {
    const def = k.status && k.status !== 'canceled' ? planByKey(k.plan_key) : null;
    return { breeder_id: k.breeder_id, business_name: k.business_name || k.email, email: k.email, plan_key: def?.key || null, plan_name: def?.name || null,
      limit: def ? (k.limit_override || def.limit) : null, price_cents: def?.price_cents || null, status: k.status, in_use: k.in_use,
      past_due_since: k.past_due_since, current_period_end: k.current_period_end, stopping: !!k.cancel_at_period_end,
      premier_enabled: !!k.premier_enabled, list_free: !!k.list_free, limit_override: k.limit_override, ended_at: k.ended_at };
  });
  const active = rows.filter((r) => r.status === 'active' && !r.stopping);
  return { on: plansOn(env), plans: PLANS.map(({ key, name, limit, price_cents }) => ({ key, name, limit, price_cents })), kennels: rows, months,
    monthly_cents: active.reduce((n, r) => n + r.price_cents, 0), failed: rows.filter((r) => r.status === 'past_due').length };
}

/** One kennel's plan, for its page in the admin. */
export async function adminKennelPlan(env, breederId) {
  return (await adminPlans(env)).kennels.find((k) => k.breeder_id === breederId)
    || { breeder_id: breederId, plan_key: null, plan_name: null, status: null, in_use: 0, premier_enabled: false, list_free: false, limit_override: null };
}

/** Amber turns Premier on or off for a kennel, or sets her own limit for it (blank for the plan's). */
export async function setPlanSettings(env, breederId, body, actor) {
  const b = await env.DB.prepare('SELECT id FROM breeders WHERE id = ?').bind(breederId).first();
  if (!b) throw notFound();
  const row = await planRow(env, breederId);
  const premier = body.premier_enabled == null ? (row?.premier_enabled || 0) : (body.premier_enabled ? 1 : 0);
  const free = body.list_free == null ? (row?.list_free || 0) : (body.list_free === true ? 1 : 0);
  let limit = row?.limit_override ?? null;
  if ('limit_override' in body) {
    limit = body.limit_override === null || body.limit_override === '' ? null : Math.floor(Number(body.limit_override));
    if (limit !== null && !(limit >= 1 && limit <= 5000)) throw bad('The limit is a number of puppies from 1 to 5,000, or blank for the plan\'s own limit.');
  }
  const t = now();
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO breeder_plans (breeder_id, premier_enabled, list_free, limit_override, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (breeder_id) DO UPDATE SET premier_enabled = excluded.premier_enabled, list_free = excluded.list_free, limit_override = excluded.limit_override, updated_at = excluded.updated_at`,
    ).bind(breederId, premier, free, limit, t),
    auditStmt(env, actor.type, actor.email, 'plan.settings', 'breeder', breederId,
      { premier_enabled: row?.premier_enabled || 0, list_free: row?.list_free || 0, limit_override: row?.limit_override ?? null }, { premier_enabled: premier, list_free: free, limit_override: limit }),
  ]);
  return adminKennelPlan(env, breederId);
}
