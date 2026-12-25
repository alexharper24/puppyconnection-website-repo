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

import { now, bad, notFound, HttpError } from './util.js';
import { settings, auditStmt, dirtyStmt } from './store.js';
import { payability } from './payments.js';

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
