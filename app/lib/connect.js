// Stripe Connect for breeders (docs/stripe-connect-plan.md, Alex 2026-11-27).
//
// A breeder's main contact links the Stripe account they already have (OAuth) or sets up a new
// one through Stripe's own sign-up. Every account has the full Stripe Dashboard, so linked and new
// accounts behave the same, and the breeder handles payouts, refunds and disputes there. A family
// then pays a deposit for a puppy as a direct charge on that account: the money goes to the
// breeder, and Puppy Connection's share, when Amber sets one, comes off as an application fee.
// Families can pay a deposit, the full price, or the balance after a deposit (Amber, 2026-11-28).
//
// No family details are stored. Stripe keeps the family's name, email and phone in the breeder's
// account, and family_payments keeps the amounts, the puppy and the state.
//
// Two providers, as lib/payments.js has, chosen by PAYMENTS_MODE: sim, the local stand-in with
// practice pages served by the portal, and stripe, the real API.

import { now, ulid, addMinutes, bad, HttpError, randomToken, sha256hex } from './util.js';
import { settings, auditStmt, dirtyStmt } from './store.js';
import { sendMail, alertOps, noticeOps } from './mail.js';
import { stripeApi, stripeForm, sim as simListing } from './payments.js';

const HOLD_MINUTES = 31; // Stripe's shortest Checkout Session is 30 minutes.
const STATE_MINUTES = 30;
const secs = (iso) => Math.floor(new Date(iso).getTime() / 1000);
const isoFromSecs = (s) => now(new Date(s * 1000));
const money = (c) => `$${(c / 100).toFixed(2)}`;
const accountStatus = (a) => ({
  charges_enabled: a.charges_enabled ? 1 : 0, payouts_enabled: a.payouts_enabled ? 1 : 0, details_submitted: a.details_submitted ? 1 : 0,
});

// ---------------------------------------------------------------- providers

/** OAuth calls go to connect.stripe.com with the secret key as the Basic user, as Stripe's reference shows. */
async function oauthPost(env, path, params) {
  if (!env.STRIPE_SECRET_KEY) throw new HttpError(503, 'Getting paid online is not set up yet.');
  const res = await fetch(`https://connect.stripe.com${path}`, {
    method: 'POST',
    headers: { authorization: `Basic ${btoa(`${env.STRIPE_SECRET_KEY}:`)}`, 'content-type': 'application/x-www-form-urlencoded' },
    body: stripeForm(params).toString(),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data.error) throw new HttpError(res.status >= 500 ? 502 : 400, data.error_description || data.error || `Stripe answered ${res.status}`);
  return data;
}

/**
 * Accounts v2 calls, which take and return JSON. Stripe refuses POST /v1/accounts for a new Connect
 * integration (found 2026-11-29 in test mode), so new accounts and their sign-up links go through
 * /v2/core. The v1 APIs still work on these accounts, so status checks and Checkout stay on v1.
 */
async function stripeV2(env, path, body, idempotencyKey) {
  if (!env.STRIPE_SECRET_KEY || !env.STRIPE_API_VERSION) throw new HttpError(503, 'Payments are not set up yet.');
  const headers = { authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, 'stripe-version': env.STRIPE_API_VERSION, 'content-type': 'application/json' };
  if (idempotencyKey) headers['idempotency-key'] = idempotencyKey;
  const res = await fetch(`https://api.stripe.com/v2${path}`, { method: 'POST', headers, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new HttpError(502, `Stripe: ${data.error?.message || res.status}`);
  return data;
}

/** A breeder sees a plain sentence, and the operators get Stripe's own words. */
async function plainStripeError(env, what, e) {
  if (!(e instanceof HttpError) || e.status !== 502) throw e;
  console.error(`${what} failed`, e.message);
  try { await alertOps(env, `Stripe refused: ${what}`, e.message); } catch { /* the breeder's message matters more */ }
  throw new HttpError(502, 'Stripe could not start the sign-up just now. Try again in a few minutes, or contact Puppy Connection if it keeps happening.');
}

const stripeConnect = {
  name: 'stripe',
  livemode: (env) => env.STRIPE_MODE === 'live',
  configured: (env) => !!(env.STRIPE_SECRET_KEY && env.STRIPE_API_VERSION && env.STRIPE_CONNECT_CLIENT_ID),
  authorizeUrl(env, { state, email, redirect }) {
    const q = new URLSearchParams({ response_type: 'code', client_id: env.STRIPE_CONNECT_CLIENT_ID, scope: 'read_write', state, redirect_uri: redirect, stripe_landing: 'login' });
    if (email) q.set('stripe_user[email]', email);
    return `https://connect.stripe.com/oauth/authorize?${q}`;
  },
  async exchange(env, code) {
    const t = await oauthPost(env, '/oauth/token', { grant_type: 'authorization_code', code });
    return { account: t.stripe_user_id, livemode: !!t.livemode };
  },
  async deauthorize(env, account) {
    try { await oauthPost(env, '/oauth/deauthorize', { client_id: env.STRIPE_CONNECT_CLIENT_ID, stripe_user_id: account }); } catch (e) {
      console.warn('deauthorize failed (the breeder may have disconnected in Stripe already)', e.message);
    }
  },
  /** A new account with the full Stripe Dashboard, Stripe collecting its fees and carrying its losses. */
  async createAccount(env, breeder) {
    try {
      const a = await stripeV2(env, '/core/accounts', {
        contact_email: breeder.email,
        ...(breeder.business_name ? { display_name: breeder.business_name } : {}),
        dashboard: 'full',
        identity: { country: 'us' },
        configuration: { merchant: { capabilities: { card_payments: { requested: true } } } },
        defaults: { responsibilities: { fees_collector: 'stripe', losses_collector: 'stripe' } },
        metadata: { breeder_id: breeder.id },
      }, `connect-create-${breeder.id}-${new Date().toISOString().slice(0, 10)}`);
      return { account: a.id, livemode: !!a.livemode, charges_enabled: 0, payouts_enabled: 0, details_submitted: 0 };
    } catch (e) { return plainStripeError(env, 'creating a breeder account', e); }
  },
  async accountLink(env, account, origin) {
    try {
      const l = await stripeV2(env, '/core/account_links', {
        account,
        use_case: { type: 'account_onboarding', account_onboarding: {
          refresh_url: `${origin}/stripe/connect/refresh`, return_url: `${origin}/stripe/connect/return`,
        } },
      });
      return l.url;
    } catch (e) { return plainStripeError(env, 'opening the account sign-up', e); }
  },
  async retrieveAccount(env, account) {
    return accountStatus(await stripeApi.call(env, 'GET', `/accounts/${encodeURIComponent(account)}`));
  },
  async createSession(env, o) {
    const s = await stripeApi.call(env, 'POST', '/checkout/sessions', {
      mode: 'payment',
      line_items: o.lines.map((l) => ({ quantity: 1, price_data: { currency: 'usd', unit_amount: l.amount, product_data: { name: l.name, description: `Paid to ${o.business}` } } })),
      // Cards only, with Apple Pay and Google Pay, and no Link, bank or pay-later options
      // (breeder-site-backend references/stripe-checkout.md, the traps found 2026-11-25).
      allowed_payment_method_types: ['card'],
      wallet_options: { link: { display: 'never' } },
      // A card fee may go on credit cards only, so debit and prepaid are refused and the fee is
      // disclosed on the checkout page, as on Teapup and Sweet Puppy Paws.
      ...(o.cardFee ? {
        payment_method_options: { card: { restrictions: { funding_types_blocked: ['debit', 'prepaid'] } } },
        custom_text: { submit: { message: `${o.business} adds a 3% fee to credit card payments, which helps cover the cost of accepting cards. Debit and prepaid cards are not taken online, so contact ${o.business} to pay another way.` } },
      } : {}),
      client_reference_id: o.paymentId,
      metadata: { family_payment_id: o.paymentId, puppy_id: o.puppyId, kind: o.kind },
      payment_intent_data: {
        description: `${o.label}, through Puppy Connection`,
        metadata: { family_payment_id: o.paymentId, puppy_id: o.puppyId },
        ...(o.fee > 0 ? { application_fee_amount: o.fee } : {}),
      },
      // The breeder needs a way to reach the family, and Stripe keeps it in their account, not here.
      phone_number_collection: { enabled: true },
      submit_type: 'pay',
      expires_at: secs(o.expiresAt),
      success_url: `${o.origin}/reserve/done?p=${o.paymentId}`,
      cancel_url: `${o.origin}/reserve/canceled?p=${o.paymentId}`,
    }, `family-${o.paymentId}`, o.account);
    return { id: s.id, url: s.url, amount_total: s.amount_total, expires_at: isoFromSecs(s.expires_at) };
  },
  retrieveSession(env, id, account) {
    return stripeApi.call(env, 'GET', `/checkout/sessions/${encodeURIComponent(id)}`, null, null, account);
  },
  async expireSession(env, id, account) {
    try { await stripeApi.call(env, 'POST', `/checkout/sessions/${encodeURIComponent(id)}/expire`, {}, null, account); } catch (e) {
      console.warn('expire failed (the session may already be complete or expired)', e.message);
    }
  },
};

const simConnect = {
  name: 'sim',
  livemode: () => false,
  configured: () => true,
  authorizeUrl(env, { state, origin }) { return `${origin}/sim/connect/oauth?state=${encodeURIComponent(state)}`; },
  async exchange(env, code) {
    const account = String(code).replace(/^sim_code_/, '');
    const a = await env.DB.prepare('SELECT id FROM sim_connect_accounts WHERE id = ?').bind(account).first();
    if (!a) throw bad('That practice code is not valid.');
    return { account, livemode: false };
  },
  async deauthorize() {},
  async createAccount(env, breeder) {
    const account = `acct_sim_${ulid()}`;
    await env.DB.prepare('INSERT INTO sim_connect_accounts (id, email) VALUES (?, ?)').bind(account, breeder.email).run();
    return { account, livemode: false, charges_enabled: 0, payouts_enabled: 0, details_submitted: 0 };
  },
  async accountLink(env, account, origin) { return `${origin}/sim/connect/onboard/${account}`; },
  async retrieveAccount(env, account) {
    const a = await env.DB.prepare('SELECT * FROM sim_connect_accounts WHERE id = ?').bind(account).first();
    if (!a) throw new HttpError(404, 'No such practice account.');
    return accountStatus(a);
  },
  async createSession(env, o) {
    const id = `cs_sim_${ulid()}`;
    const exp = secs(o.expiresAt);
    await env.DB.prepare(
      `INSERT INTO sim_sessions (id, status, payment_status, client_reference_id, price_id, quantity, unit_amount,
         amount_total, currency, customer_email, success_url, cancel_url, created, expires_at)
       VALUES (?, 'open', 'unpaid', ?, 'family_deposit', 1, ?, ?, 'usd', NULL, ?, ?, ?, ?)`,
    ).bind(id, o.paymentId, o.amount, o.amount, `${o.origin}/reserve/done?p=${o.paymentId}`, `${o.origin}/reserve/canceled?p=${o.paymentId}`,
      Math.floor(Date.now() / 1000), exp).run();
    return { id, url: `${o.origin}/sim/family/${id}`, amount_total: o.amount, expires_at: isoFromSecs(exp) };
  },
  retrieveSession: (env, id) => simListing.retrieveSession(env, id),
  expireSession: (env, id) => simListing.expireSession(env, id),
};

export function connectProvider(env) {
  if (env.PAYMENTS_MODE === 'sim') return simConnect;
  if (env.PAYMENTS_MODE === 'stripe') return stripeConnect;
  throw new HttpError(503, 'Getting paid online is not set up yet.');
}

export const simConnectProvider = simConnect;

function ready(env) {
  const p = connectProvider(env);
  if (!p.configured(env)) throw new HttpError(503, 'Getting paid online is not set up yet.');
  return p;
}

// ---------------------------------------------------------------- the kennel's account

export async function kennelAccount(env, breederId) {
  return env.DB.prepare('SELECT * FROM breeder_stripe_accounts WHERE breeder_id = ?').bind(breederId).first();
}

/** What the portal's Take deposits online card shows. Refreshes from Stripe while the account is not ready yet. */
export async function connectStatus(env, breeder) {
  let mode = 'off';
  try { mode = connectProvider(env).configured(env) ? env.PAYMENTS_MODE : 'off'; } catch { mode = 'off'; }
  let a = await kennelAccount(env, breeder.id);
  if (a && !a.charges_enabled && mode !== 'off') {
    try { a = await saveStatus(env, a.account_id, await connectProvider(env).retrieveAccount(env, a.account_id)) || a; } catch (e) {
      console.warn('account refresh failed', e.message);
    }
  }
  const s = await settings(env);
  return {
    mode, fee_percent: s.familyFeePercent, pay: await kennelPaySettings(env, breeder.id),
    account: a ? {
      how: a.how, ready: !!a.charges_enabled, payouts: !!a.payouts_enabled, details_submitted: !!a.details_submitted,
      // The last four, enough to recognize it in Stripe without showing the whole id.
      ending: String(a.account_id).slice(-4), connected_at: a.connected_at, connected_by: a.connected_by,
    } : null,
  };
}

/** Write an account's status from Stripe, mark the site changed when taking payments switched, and return the row. */
async function saveStatus(env, account, st) {
  const t = now();
  const res = await env.DB.batch([
    // The site's Reserve buttons follow charges_enabled, so a change there needs a publish. First, guarded on the change.
    env.DB.prepare(`UPDATE site_state SET dirty = 1, dirty_since = COALESCE(dirty_since, ?), generation = generation + 1
                     WHERE id = 1 AND EXISTS (SELECT 1 FROM breeder_stripe_accounts WHERE account_id = ? AND charges_enabled != ?)`).bind(t, account, st.charges_enabled),
    env.DB.prepare(`UPDATE breeder_stripe_accounts SET charges_enabled = ?, payouts_enabled = ?, details_submitted = ?, updated_at = ?
                     WHERE account_id = ?`).bind(st.charges_enabled, st.payouts_enabled, st.details_submitted, t, account),
  ]);
  if (!res[1].meta.changes) return null;
  return env.DB.prepare('SELECT * FROM breeder_stripe_accounts WHERE account_id = ? LIMIT 1').bind(account).first();
}

// An operator managing the kennel (Manage as this breeder) may connect it too, because Amber
// manages some kennels' Stripe accounts for them (Luke Blakeslee, 2026-11-28).
function requireMain(sess) {
  if (sess.operator) return;
  if (String(sess.email).toLowerCase() !== String(sess.breeder.email).toLowerCase()) {
    throw new HttpError(403, 'Only the kennel\'s main contact can connect a Stripe account.');
  }
}

async function noAccountYet(env, breederId) {
  const a = await kennelAccount(env, breederId);
  if (a && (a.how === 'linked' || a.details_submitted)) throw bad('This kennel already has a Stripe account connected. Unlink it first to use another.');
  return a;
}

/** Start linking an existing Stripe account. Returns the Stripe address to send the breeder to. */
export async function startLink(env, sess, origin) {
  requireMain(sess);
  const p = ready(env);
  await noAccountYet(env, sess.breeder.id);
  const state = randomToken();
  const t = now();
  await env.DB.prepare('INSERT INTO connect_states (state_hash, breeder_id, email, created_at, expires_at) VALUES (?, ?, ?, ?, ?)')
    .bind(await sha256hex(state), sess.breeder.id, sess.email, t, addMinutes(t, STATE_MINUTES)).run();
  return p.authorizeUrl(env, { state, email: sess.breeder.email, origin, redirect: `${origin}/stripe/connect/oauth-return` });
}

/**
 * Stripe sends the breeder back with a code and the state. The state must be this kennel's, unused
 * and current, and the signed-in person must be the one who started it.
 */
export async function finishLink(env, sess, { code, state, error, error_description: why }) {
  if (error) throw bad(error === 'access_denied' ? 'The Stripe account was not linked.' : `Stripe did not link the account: ${why || error}`);
  if (!code || !state) throw bad('Stripe did not send the link back. Please try again.');
  const t = now();
  const hash = await sha256hex(state);
  const r = await env.DB.prepare(`UPDATE connect_states SET used_at = ? WHERE state_hash = ? AND used_at IS NULL AND expires_at > ?
                                   AND breeder_id = ? AND email = ?`).bind(t, hash, t, sess.breeder.id, sess.email).run();
  if (r.meta.changes !== 1) throw bad('That link has expired or belongs to another sign-in. Start again from Take deposits online on your Account page.');
  const p = ready(env);
  const { account, livemode } = await p.exchange(env, code);
  const [type, actor] = sess.breeder.actor || ['breeder', sess.email];
  if (livemode !== p.livemode(env)) throw bad('Stripe linked a test account to the live site, or the other way round. Nothing was saved.');
  const st = await p.retrieveAccount(env, account);
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO breeder_stripe_accounts (breeder_id, account_id, how, livemode, charges_enabled, payouts_enabled, details_submitted, connected_by, connected_at, updated_at)
                    VALUES (?, ?, 'linked', ?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT (breeder_id) DO UPDATE SET account_id = excluded.account_id, how = 'linked', livemode = excluded.livemode,
                      charges_enabled = excluded.charges_enabled, payouts_enabled = excluded.payouts_enabled, details_submitted = excluded.details_submitted,
                      connected_by = excluded.connected_by, connected_at = excluded.connected_at, updated_at = excluded.updated_at`)
      .bind(sess.breeder.id, account, livemode ? 1 : 0, st.charges_enabled, st.payouts_enabled, st.details_submitted, actor, t, t),
    auditStmt(env, type, actor, 'stripe.link', 'breeder', sess.breeder.id, null, { account, ...st }),
    ...(st.charges_enabled ? [dirtyStmt(env)] : []),
  ]);
  return st;
}

/** Set up a new Stripe account, or carry on with one whose sign-up is unfinished. Returns Stripe's sign-up address. */
export async function startNew(env, sess, origin) {
  requireMain(sess);
  const p = ready(env);
  const existing = await noAccountYet(env, sess.breeder.id);
  let account = existing?.account_id;
  if (!account) {
    const a = await p.createAccount(env, sess.breeder);
    account = a.account;
    const t = now();
    const [type, actor] = sess.breeder.actor || ['breeder', sess.email];
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO breeder_stripe_accounts (breeder_id, account_id, how, livemode, charges_enabled, payouts_enabled, details_submitted, connected_by, connected_at, updated_at)
                      VALUES (?, ?, 'created', ?, ?, ?, ?, ?, ?, ?)`)
        .bind(sess.breeder.id, account, a.livemode ? 1 : 0, a.charges_enabled, a.payouts_enabled, a.details_submitted, actor, t, t),
      auditStmt(env, type, actor, 'stripe.create', 'breeder', sess.breeder.id, null, { account }),
    ]);
  }
  return p.accountLink(env, account, origin);
}

/** Stripe's sign-up returned or its link went stale. Refresh the status, and give a fresh link when it is unfinished. */
export async function afterOnboarding(env, breederId, origin, wantLink) {
  const a = await kennelAccount(env, breederId);
  if (!a) return { status: 'none' };
  const p = connectProvider(env);
  const row = await saveStatus(env, a.account_id, await p.retrieveAccount(env, a.account_id)) || a;
  if (wantLink && a.how === 'created' && !row.details_submitted) return { status: 'unfinished', url: await p.accountLink(env, a.account_id, origin) };
  return { status: row.charges_enabled ? 'ready' : 'pending' };
}

/** Stop taking deposits through this account. A linked account is also disconnected from the platform in Stripe. */
export async function unlink(env, sess) {
  requireMain(sess);
  const a = await kennelAccount(env, sess.breeder.id);
  if (!a) throw bad('No Stripe account is connected.');
  const open = await env.DB.prepare("SELECT 1 AS x FROM family_payments WHERE breeder_id = ? AND status IN ('creating','open') AND expires_at > ?")
    .bind(sess.breeder.id, now()).first();
  if (open) throw bad('A family is paying a deposit right now. Try again in half an hour.');
  const others = await env.DB.prepare('SELECT COUNT(*) AS n FROM breeder_stripe_accounts WHERE account_id = ? AND breeder_id != ?').bind(a.account_id, a.breeder_id).first();
  if (a.how === 'linked' && !others.n) await connectProvider(env).deauthorize(env, a.account_id);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM breeder_stripe_accounts WHERE breeder_id = ?').bind(sess.breeder.id),
    auditStmt(env, 'breeder', sess.email, 'stripe.unlink', 'breeder', sess.breeder.id, { account: a.account_id, how: a.how }, null),
    dirtyStmt(env),
  ]);
}

// ---------------------------------------------------------------- a family's payment
//
// Three kinds (Amber, 2026-11-28): a deposit, which holds the puppy; the full price up front; and
// the balance, the price less a paid deposit, paid from a private link the breeder sends the
// family. The site keeps no family details, so it cannot find the family for the balance itself.

const KIND_WORD = { deposit: 'deposit', full: 'full-price payment', balance: 'balance payment' };
const KIND_LABEL = { deposit: 'Deposit', full: 'Full price', balance: 'Balance' };
/** "Deposit for Clover", the line on Stripe's page and the family's receipt. */
export const paymentLabel = (kind, puppy) => `${KIND_LABEL[kind] || 'Payment'} for ${puppy}`;
const paidStmtBalance = "(SELECT 1 FROM family_payments g WHERE g.deposit_id = f.id AND g.kind = 'balance' AND g.paid_at IS NOT NULL)";

/**
 * The puppy behind a Reserve page, with its breeder and account, or null. Shared by the page,
 * the payment and the export, so they never disagree about who can reserve what.
 */
export async function reserveTarget(env, slug) {
  return env.DB.prepare(
    `SELECT p.*, bp.business_name, bp.slug AS breeder_slug, b.email AS breeder_email, b.status AS breeder_status,
            a.account_id, a.charges_enabled, a.livemode AS account_livemode, COALESCE(ks.card_fee, 0) AS card_fee, COALESCE(ks.tax_bp, 0) AS tax_bp,
            (SELECT 1 FROM public_puppies pp WHERE pp.id = p.id) AS is_public
       FROM puppies p JOIN breeders b ON b.id = p.breeder_id LEFT JOIN breeder_profiles bp ON bp.breeder_id = p.breeder_id
       LEFT JOIN breeder_stripe_accounts a ON a.breeder_id = p.breeder_id
       LEFT JOIN kennel_pay_settings ks ON ks.breeder_id = p.breeder_id
      WHERE p.slug = ?1 OR p.id = (SELECT puppy_id FROM puppy_old_slugs WHERE slug = ?1)
      ORDER BY p.slug = ?1 DESC LIMIT 1`,
  ).bind(String(slug || '')).first();
}

/**
 * What a family can pay for this puppy, in cents. The full price whenever a price is set, and the
 * deposit when one is set below the price (a deposit at or over the price is the price).
 */
export function payChoices(x) {
  const full = x && x.price_cents > 0 ? x.price_cents : null;
  const deposit = x && x.deposit_cents > 0 && (!full || x.deposit_cents < full) ? x.deposit_cents : null;
  return { deposit, full };
}

/** Why this puppy cannot be paid for through the site right now (as kind, or at all), or null when it can. */
export function reserveProblem(env, x, kind = null) {
  if (!x || !x.is_public) return 'This puppy is not listed on Puppy Connection.';
  if (x.availability === 'pending') return `${x.name} is already reserved and pending.`;
  if (x.availability !== 'available') return `${x.name} has found a home.`;
  if (x.apply_url) return `${x.name}'s breeder takes an application on their own website first.`;
  if (!x.account_id || !x.charges_enabled) return 'This breeder does not take payments through Puppy Connection. Contact them directly.';
  const c = payChoices(x);
  if (kind === 'deposit' && !c.deposit) return 'This breeder does not take a deposit for this puppy through Puppy Connection. Contact them directly.';
  if (kind === 'full' && !c.full) return 'This breeder has not set a price for this puppy. Contact them directly.';
  if (!c.deposit && !c.full) return 'This breeder has not set a price for this puppy. Contact them directly.';
  return null;
}

/** Puppy Connection's share of a payment, in cents, never the whole payment. */
export function familyFee(amount, percent) {
  const fee = Math.round(amount * percent / 100);
  return fee > 0 && fee < amount ? fee : 0;
}

// ---------------------------------------------------------------- card fee and sales tax
//
// As on Teapup and Sweet Puppy Paws (hs-proposals/teapup/2026-11-payments, 2026-11-27), each kennel
// chooses: a 3% fee on credit cards, taken on the amount before tax, and a sales tax rate, charged on
// the price plus the fee for a payment in full and for the balance, never on a deposit. The balance
// is the full-payment total less what the deposit took, so every path costs the family the same.

export const CARD_FEE_RATE = 0.03;
const pct = (bp) => `${(bp / 100).toFixed(3).replace(/\.?0+$/, '')}%`;

/** A kennel's choices, { card_fee: 0|1, tax_bp }, with none set meaning no fee and no tax. */
export async function kennelPaySettings(env, breederId) {
  const r = await env.DB.prepare('SELECT card_fee, tax_bp FROM kennel_pay_settings WHERE breeder_id = ?').bind(breederId).first().catch(() => null);
  return { card_fee: r ? r.card_fee : 0, tax_bp: r ? r.tax_bp : 0 };
}

/** Save the kennel's fee and tax choices. Only the main contact, or Puppy Connection managing the kennel. */
export async function saveKennelPaySettings(env, sess, body) {
  requireMain(sess);
  const fee = body.card_fee === true || body.card_fee === 1 || body.card_fee === '1' ? 1 : 0;
  const rate = Number(String(body.tax_percent ?? '0').replace('%', '').trim() || 0);
  if (!Number.isFinite(rate) || rate < 0 || rate > 15) throw bad('Give the sales tax rate as a percent from 0 to 15, such as 7.');
  const bp = Math.round(rate * 100);
  const [type, actor] = sess.breeder.actor || ['breeder', sess.email];
  const before = await kennelPaySettings(env, sess.breeder.id);
  const t = now();
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO kennel_pay_settings (breeder_id, card_fee, tax_bp, updated_by, updated_at) VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT (breeder_id) DO UPDATE SET card_fee = excluded.card_fee, tax_bp = excluded.tax_bp, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .bind(sess.breeder.id, fee, bp, actor, t),
    auditStmt(env, type, actor, 'stripe.pay_settings', 'breeder', sess.breeder.id, before, { card_fee: fee, tax_bp: bp }),
  ]);
  return { card_fee: fee, tax_bp: bp };
}

/**
 * The parts of one payment in cents: base (the deposit, the price or what is left of it), the card
 * fee, the tax and the total, with Stripe's line items. paid is the deposit already paid, as
 * { base, fee }, for a balance.
 */
export function priceParts(kind, { price = 0, deposit = 0, paid = null }, cfg, puppy) {
  const rate = cfg.card_fee ? CARD_FEE_RATE : 0;
  const fullFee = Math.round(rate * price);
  const fullTax = Math.round((cfg.tax_bp / 10000) * (price + fullFee));
  let base, fee, tax;
  if (kind === 'deposit') { base = deposit; fee = Math.round(rate * deposit); tax = 0; }
  else if (kind === 'full') { base = price; fee = fullFee; tax = fullTax; }
  else { base = Math.max(0, price - (paid?.base || 0)); fee = Math.max(0, fullFee - (paid?.fee || 0)); tax = fullTax; }
  const lines = [{ name: paymentLabel(kind, puppy), amount: base }];
  if (fee) lines.push({ name: 'Credit card fee (3%)', amount: fee });
  if (tax) lines.push({ name: `Sales tax (${pct(cfg.tax_bp)})`, amount: tax });
  return { base, fee, tax, total: base + fee + tax, lines: lines.filter((l) => l.amount > 0) };
}

/** Hold the puppy, record the payment and open Stripe's payment page on the breeder's account. */
async function openPayment(env, p, o) {
  const s = await settings(env);
  const t = now();
  const id = ulid();
  const pr = o.parts;
  // Puppy Connection's share, when Amber sets one, comes off the deposit, price or balance alone.
  const fee = familyFee(pr.base, s.familyFeePercent);
  try {
    await env.DB.batch([
      env.DB.prepare('DELETE FROM family_holds WHERE puppy_id = ? AND expires_at <= ?').bind(o.puppyId, t),
      env.DB.prepare(`INSERT INTO family_payments (id, kind, deposit_id, puppy_id, breeder_id, account_id, livemode, status, puppy_name,
                        amount_cents, base_cents, card_fee_cents, tax_cents, fee_cents, created_at, updated_at)
                      VALUES (?, ?, ?, ?, ?, ?, ?, 'creating', ?, ?, ?, ?, ?, ?, ?, ?)`)
        .bind(id, o.kind, o.depositId || null, o.puppyId, o.breederId, o.account, p.livemode(env) ? 1 : 0, o.puppyName,
          pr.total, pr.base, pr.fee, pr.tax, fee, t, t),
      env.DB.prepare('INSERT INTO family_holds (puppy_id, payment_id, expires_at) VALUES (?, ?, ?)').bind(o.puppyId, id, addMinutes(t, HOLD_MINUTES + 5)),
    ]);
  } catch (e) {
    if (/UNIQUE|PRIMARY KEY|constraint/i.test(String(e.message))) throw new HttpError(409, o.busy);
    throw e;
  }
  let session;
  try {
    session = await p.createSession(env, {
      paymentId: id, puppyId: o.puppyId, puppyName: o.puppyName, label: paymentLabel(o.kind, o.puppyName), kind: o.kind, lines: pr.lines,
      cardFee: pr.fee > 0, business: o.business || 'the breeder', account: o.account, amount: pr.total, fee, origin: o.origin, expiresAt: addMinutes(t, HOLD_MINUTES),
    });
  } catch (e) {
    await releaseDeposit(env, id, 'failed');
    throw e instanceof HttpError ? e : new HttpError(502, 'The payment page could not be opened. Please try again.');
  }
  if (session.amount_total !== pr.total) {
    await p.expireSession(env, session.id, o.account);
    await releaseDeposit(env, id, 'failed');
    throw new HttpError(502, 'The payment amount did not match, so the payment was stopped.');
  }
  await env.DB.batch([
    env.DB.prepare("UPDATE family_payments SET status = 'open', stripe_session_id = ?, expires_at = ?, updated_at = ? WHERE id = ? AND status = 'creating'")
      .bind(session.id, session.expires_at, now(), id),
    env.DB.prepare('UPDATE family_holds SET expires_at = ? WHERE payment_id = ?').bind(addMinutes(session.expires_at, 5), id),
  ]);
  return { id, url: session.url };
}

/** A family pays a deposit or the full price from the Reserve page. Returns the payment page address. */
export async function startPayment(env, slug, origin, kind = 'deposit') {
  if (kind !== 'deposit' && kind !== 'full') throw bad('Choose a deposit or the full price.');
  const x = await reserveTarget(env, slug);
  const why = reserveProblem(env, x, kind);
  if (why) throw bad(why);
  const p = connectProvider(env);
  if (!!x.account_livemode !== p.livemode(env)) throw bad('This breeder does not take payments through Puppy Connection right now. Contact them directly.');
  const c = payChoices(x);
  return openPayment(env, p, {
    kind, depositId: null, puppyId: x.id, puppyName: x.name, breederId: x.breeder_id, account: x.account_id, business: x.business_name,
    parts: priceParts(kind, { price: c.full || 0, deposit: c.deposit || 0 }, x, x.name), origin,
    busy: `Another family is paying for ${x.name} right now. If they do not finish, ${x.name} is open again within the hour.`,
  });
}
export const startDeposit = (env, slug, origin) => startPayment(env, slug, origin, 'deposit');

/** The balance after a paid deposit row d, from the puppy's price and the kennel's choices as they are now. */
export const balanceParts = (d, cfg) => priceParts('balance', { price: d.price_cents || 0, paid: { base: d.base_cents, fee: d.card_fee_cents } }, cfg, d.puppy_name);
/** What is left of the price after a deposit, in cents, before any fee or tax. */
export const balanceDue = (d) => (d && d.price_cents > d.base_cents ? d.price_cents - d.base_cents : 0);

/** The paid deposit behind a balance link, with the puppy's price and the kennel's account, or null. */
export async function balanceTarget(env, token) {
  if (!token || String(token).length < 20) return null;
  return env.DB.prepare(
    `SELECT f.*, p.slug, p.price_cents, bp.business_name, a.account_id AS current_account, a.charges_enabled,
            COALESCE(ks.card_fee, 0) AS card_fee, COALESCE(ks.tax_bp, 0) AS tax_bp, ${paidStmtBalance} AS balance_paid
       FROM family_payments f JOIN puppies p ON p.id = f.puppy_id
       LEFT JOIN breeder_profiles bp ON bp.breeder_id = f.breeder_id
       LEFT JOIN breeder_stripe_accounts a ON a.breeder_id = f.breeder_id
       LEFT JOIN kennel_pay_settings ks ON ks.breeder_id = f.breeder_id
      WHERE f.balance_token_hash = ? AND f.kind = 'deposit' AND f.status = 'paid'`,
  ).bind(await sha256hex(String(token))).first();
}

/** Why this balance cannot be paid through the site, or null when it can. */
export function balanceProblem(env, d) {
  if (!d) return 'This payment link is not valid any more. Ask the breeder for a new one.';
  if (d.balance_paid) return `The balance for ${d.puppy_name} is already paid.`;
  if (d.refunded_cents > 0 || d.dispute_status) return `The deposit for ${d.puppy_name} was refunded or is disputed, so please contact the breeder directly.`;
  if (d.current_account !== d.account_id || !d.charges_enabled) return 'This breeder does not take payments through Puppy Connection right now. Contact them directly.';
  if (!balanceDue(d)) return `There is no balance left to pay for ${d.puppy_name}. Contact the breeder if you think there is.`;
  return null;
}

/** A family pays the balance from the breeder's link. Returns the payment page address. */
export async function startBalance(env, token, origin) {
  const d = await balanceTarget(env, token);
  const why = balanceProblem(env, d);
  if (why) throw bad(why);
  const p = connectProvider(env);
  if (!!d.livemode !== p.livemode(env)) throw bad('This breeder does not take payments through Puppy Connection right now. Contact them directly.');
  return openPayment(env, p, {
    kind: 'balance', depositId: d.id, puppyId: d.puppy_id, puppyName: d.puppy_name, breederId: d.breeder_id, account: d.account_id,
    business: d.business_name, parts: balanceParts(d, d), origin,
    busy: `A payment for ${d.puppy_name} is already open. If it was not finished, try again within the hour.`,
  });
}

/** The kennel's paid payments through the site, newest first, for the portal's Account card. */
export async function kennelPayments(env, breederId) {
  const { results } = await env.DB.prepare(
    `SELECT f.id, f.kind, f.puppy_name, f.amount_cents, f.base_cents, f.card_fee_cents, f.refunded_cents, f.dispute_status, f.paid_at, p.price_cents,
            ${paidStmtBalance} AS balance_paid
       FROM family_payments f JOIN puppies p ON p.id = f.puppy_id
      WHERE f.breeder_id = ? AND f.status = 'paid' ORDER BY f.paid_at DESC LIMIT 50`,
  ).bind(breederId).all().catch(() => ({ results: [] }));
  const cfg = await kennelPaySettings(env, breederId);
  return results.map((r) => ({
    id: r.id, kind: r.kind, puppy: r.puppy_name, amount_cents: r.amount_cents, paid_at: r.paid_at,
    refunded: r.refunded_cents > 0, disputed: !!r.dispute_status, balance_paid: !!r.balance_paid,
    balance_cents: r.kind === 'deposit' && !r.balance_paid && !r.refunded_cents && !r.dispute_status && balanceDue(r) ? balanceParts(r, cfg).total : 0,
  }));
}

/**
 * A fresh balance link for a paid deposit, for the breeder to send the family. Only the hash is
 * kept, so each request makes a new link and the one before stops working.
 */
export async function issueBalanceLink(env, sess, id, origin) {
  const d = await env.DB.prepare(
    `SELECT f.*, p.price_cents, ${paidStmtBalance} AS balance_paid
       FROM family_payments f JOIN puppies p ON p.id = f.puppy_id
      WHERE f.id = ? AND f.breeder_id = ? AND f.kind = 'deposit' AND f.status = 'paid'`,
  ).bind(String(id || ''), sess.breeder.id).first();
  if (!d) throw bad('That deposit was not found.');
  if (d.balance_paid) throw bad(`The balance for ${d.puppy_name} is already paid.`);
  if (d.refunded_cents > 0 || d.dispute_status) throw bad(`The deposit for ${d.puppy_name} was refunded or is disputed, so there is no balance to collect here.`);
  const due = balanceDue(d);
  if (!due) throw bad(`${d.puppy_name}'s price is not more than the deposit, so there is no balance. Change the price on the puppy first.`);
  const total = balanceParts(d, await kennelPaySettings(env, sess.breeder.id)).total;
  const token = randomToken();
  const [type, actor] = sess.breeder.actor || ['breeder', sess.email];
  await env.DB.batch([
    env.DB.prepare('UPDATE family_payments SET balance_token_hash = ?, updated_at = ? WHERE id = ?').bind(await sha256hex(token), now(), d.id),
    auditStmt(env, type, actor, 'balance.link', 'puppy', d.puppy_id, null, { payment: d.id, balance_cents: total }),
  ]);
  return { url: `${origin}/reserve/balance/${token}`, balance_cents: total, puppy: d.puppy_name };
}

/** Close an unpaid payment and free its puppy. Never touches a paid one. */
export async function releaseDeposit(env, id, status) {
  await env.DB.batch([
    env.DB.prepare("UPDATE family_payments SET status = ?, updated_at = ? WHERE id = ? AND paid_at IS NULL AND status IN ('creating','open')").bind(status, now(), id),
    env.DB.prepare('DELETE FROM family_holds WHERE payment_id = ?').bind(id),
  ]);
}

/** The family left Stripe's page without paying. */
export async function cancelDeposit(env, id) {
  const fp = await env.DB.prepare('SELECT * FROM family_payments WHERE id = ?').bind(String(id || '')).first();
  if (!fp) return null;
  if (fp.status === 'open') {
    await connectProvider(env).expireSession(env, fp.stripe_session_id, fp.account_id);
    await releaseDeposit(env, fp.id, 'expired');
  }
  return fp;
}

/**
 * A family who left Stripe's page with the browser's back button still holds the puppy until
 * Stripe closes the page half an hour later, so their own second try was told another family
 * was paying (Amber, 2026-12-17). When the hold on this puppy belongs to the payment this
 * browser started, close that payment and free the puppy. A payment that went through is
 * recorded instead and never closed. True when the puppy was freed.
 */
export async function releaseOwnHold(env, slug, paymentId, ctx) {
  if (!paymentId) return false;
  const x = await reserveTarget(env, slug);
  const hold = x && await env.DB.prepare('SELECT payment_id FROM family_holds WHERE puppy_id = ?').bind(x.id).first();
  if (!hold || hold.payment_id !== paymentId) return false;
  const r = await fulfillDeposit(env, paymentId, 'second_try', ctx);
  if (r.status !== 'unpaid' || !r.payment || r.payment.status !== 'open') return false;
  await cancelDeposit(env, paymentId);
  return true;
}

/**
 * The one function that records a paid payment. Called from the webhook and the success page,
 * possibly at the same moment, and safe every time: every statement is guarded on the payment
 * still being unpaid and the last one sets paid_at, in one batch. A deposit makes the puppy
 * pending when it was still available. The full price makes it placed when it was still available,
 * and a balance makes it placed when it was available or pending (Amber, 2026-12-17). A puppy the
 * breeder already moved elsewhere is left as it is.
 */
const PAID_MOVES = {
  deposit: { to: 'pending', from: ['available'] },
  full: { to: 'placed', from: ['available'] },
  balance: { to: 'placed', from: ['available', 'pending'] },
};
export async function fulfillDeposit(env, id, source, ctx) {
  const fp = await env.DB.prepare('SELECT * FROM family_payments WHERE id = ?').bind(String(id || '')).first();
  if (!fp) return { status: 'unknown' };
  if (fp.paid_at) return { status: 'paid', won: false, payment: fp };
  if (!fp.stripe_session_id) return { status: 'unpaid', payment: fp };
  const p = connectProvider(env);
  const s = await p.retrieveSession(env, fp.stripe_session_id, fp.account_id);
  const problems = [];
  if (s.client_reference_id !== fp.id) problems.push('the session names another payment');
  if (s.mode !== 'payment') problems.push(`mode is ${s.mode}`);
  if (s.currency !== fp.currency) problems.push(`currency is ${s.currency}`);
  if (s.amount_total !== fp.amount_cents) problems.push(`amount ${s.amount_total} against ${fp.amount_cents} expected`);
  if (!!s.livemode !== p.livemode(env)) problems.push('live and test mode disagree');
  const word = KIND_WORD[fp.kind] || 'payment';
  if (problems.length) {
    await env.DB.prepare("UPDATE family_payments SET status = 'needs_review', review_reason = ?, updated_at = ? WHERE id = ? AND paid_at IS NULL")
      .bind(problems.join('; '), now(), fp.id).run();
    await alertOps(env, `A family ${word} needs review`, `Payment ${fp.id} for ${fp.puppy_name}: ${problems.join('; ')}. The puppy was not changed.`);
    return { status: 'needs_review', problems };
  }
  if (s.payment_status !== 'paid') return { status: 'unpaid', payment: fp };

  const t = now();
  const unpaid = 'EXISTS (SELECT 1 FROM family_payments WHERE id = ? AND paid_at IS NULL)';
  const move = PAID_MOVES[fp.kind] || PAID_MOVES.deposit;
  const from = move.from.map((a) => `'${a}'`).join(', ');
  const res = await env.DB.batch([
    env.DB.prepare(`UPDATE site_state SET dirty = 1, dirty_since = COALESCE(dirty_since, ?), generation = generation + 1
                     WHERE id = 1 AND ${unpaid} AND EXISTS (SELECT 1 FROM puppies WHERE id = ? AND availability IN (${from}))`).bind(t, fp.id, fp.puppy_id),
    env.DB.prepare(`UPDATE puppies SET availability = ?, updated_at = ?, version = version + 1
                     WHERE id = ? AND breeder_id = ? AND availability IN (${from}) AND ${unpaid}`).bind(move.to, t, fp.puppy_id, fp.breeder_id, fp.id),
    env.DB.prepare(`INSERT INTO audit_log (at, actor_type, actor, action, entity, entity_id, after_json)
                     SELECT ?, 'stripe', ?, ?, 'puppy', ?, ? WHERE ${unpaid}`)
      .bind(t, source, `${fp.kind}.paid`, fp.puppy_id, JSON.stringify({ payment: fp.id, amount_cents: fp.amount_cents, fee_cents: fp.fee_cents }), fp.id),
    env.DB.prepare('DELETE FROM family_holds WHERE payment_id = ?').bind(fp.id),
    env.DB.prepare(`UPDATE family_payments SET status = 'paid', paid_at = ?, stripe_payment_intent_id = ?, updated_at = ?
                     WHERE id = ? AND paid_at IS NULL`).bind(t, s.payment_intent || null, t, fp.id),
  ]);
  const won = res[4].meta.changes === 1;
  // More than 1 when the placed_at trigger on puppies also counts (schema.sql), so any change means the status moved.
  const moved = res[1].meta.changes > 0;
  // reserved records that a deposit or the full price took the puppy off the market; a balance never sets it.
  const reserved = moved && fp.kind !== 'balance';
  if (won && reserved) await env.DB.prepare('UPDATE family_payments SET reserved = 1 WHERE id = ?').bind(fp.id).run();
  if (won) {
    const after = (async () => {
      const b = await env.DB.prepare('SELECT b.email, bp.business_name FROM breeders b LEFT JOIN breeder_profiles bp ON bp.breeder_id = b.id WHERE b.id = ?').bind(fp.breeder_id).first();
      await sendMail(env, b.email, 'family_deposit', { kind: fp.kind, puppy: fp.puppy_name, amountCents: fp.amount_cents, baseCents: fp.base_cents, reserved, moved, portalUrl: env.PORTAL_ORIGIN || '' });
      const what = fp.kind === 'full' ? `${money(fp.amount_cents)}, the full price,` : fp.kind === 'balance' ? `the ${money(fp.amount_cents)} balance` : `a ${money(fp.amount_cents)} deposit`;
      await noticeOps(env, `A family paid ${fp.kind === 'full' ? 'the full price' : fp.kind === 'balance' ? 'the balance' : 'a deposit'} for ${fp.puppy_name}`,
        `${b.business_name || b.email} received ${what} for ${fp.puppy_name} through their own Stripe account` +
        (fp.fee_cents ? `, with a ${money(fp.fee_cents)} share for Puppy Connection` : '') + '. ' +
        (fp.kind === 'balance' ? `${fp.puppy_name} is paid in full${moved ? ' and now marked placed on the site' : ''}.`
          : moved ? `${fp.puppy_name} is now marked ${move.to} on the site.` : `${fp.puppy_name} was no longer available when the payment finished, so the breeder has been asked to check it in Stripe.`));
    })().catch((e) => console.error('post-payment work failed', e));
    if (ctx?.waitUntil) ctx.waitUntil(after); else await after;
  }
  return { status: 'paid', won, reserved, moved, payment: fp };
}
export const fulfillPayment = fulfillDeposit;
export const kindWord = (kind) => KIND_WORD[kind] || 'payment';

// ---------------------------------------------------------------- Connect events

/** Dispatch one verified event from a connected account (event.account names it). */
export async function handleConnectEvent(env, event, ctx) {
  const p = connectProvider(env);
  if (!!event.livemode !== p.livemode(env)) return 'ignored: mode mismatch';
  const t = now();
  await env.DB.prepare('INSERT OR IGNORE INTO stripe_events (event_id, type, livemode, received_at) VALUES (?, ?, ?, ?)')
    .bind(event.id, event.type, event.livemode ? 1 : 0, t).run();
  const seen = await env.DB.prepare('SELECT processed_at FROM stripe_events WHERE event_id = ?').bind(event.id).first();
  if (seen?.processed_at) return 'duplicate';

  const obj = event.data?.object || {};
  const mine = async () => env.DB.prepare('SELECT * FROM family_payments WHERE id = ? AND account_id = ?')
    .bind(obj.metadata?.family_payment_id || obj.client_reference_id || '', event.account || '').first();
  const byIntent = () => env.DB.prepare('SELECT * FROM family_payments WHERE stripe_payment_intent_id = ? AND account_id = ?').bind(obj.payment_intent || '', event.account || '').first();
  let result = 'ignored';
  switch (event.type) {
    case 'account.updated':
      result = (await saveStatus(env, obj.id, accountStatus(obj))) ? 'status saved' : 'unknown account';
      break;
    case 'account.application.deauthorized': {
      const r = await env.DB.batch([
        env.DB.prepare('DELETE FROM breeder_stripe_accounts WHERE account_id = ?').bind(event.account || ''),
        auditStmt(env, 'stripe', 'webhook', 'stripe.deauthorized', 'stripe_account', event.account || 'unknown', null, null),
        dirtyStmt(env),
      ]);
      result = r[0].meta.changes ? 'unlinked' : 'unknown account';
      if (r[0].meta.changes) await noticeOps(env, 'A breeder disconnected their Stripe account', `Stripe account ending ${String(event.account).slice(-4)} disconnected from Puppy Connection in Stripe, so its puppies no longer take payments through the site.`);
      break;
    }
    case 'checkout.session.completed':
    case 'checkout.session.async_payment_succeeded': {
      const fp = await mine();
      result = fp ? (await fulfillDeposit(env, fp.id, 'webhook', ctx)).status : 'unknown session';
      break;
    }
    case 'checkout.session.async_payment_failed':
    case 'checkout.session.expired': {
      const fp = await mine();
      if (fp) await releaseDeposit(env, fp.id, event.type.endsWith('failed') ? 'failed' : 'expired');
      result = fp ? 'released' : 'unknown session';
      break;
    }
    // The breeder refunds in their own Stripe Dashboard. The puppy stays as it is until they change it.
    case 'charge.refunded': {
      const fp = await byIntent();
      if (!fp) { result = 'unknown payment'; break; }
      await env.DB.batch([
        env.DB.prepare('UPDATE family_payments SET refunded_cents = ?, updated_at = ? WHERE id = ?').bind(obj.amount_refunded || 0, t, fp.id),
        auditStmt(env, 'stripe', 'webhook', `${fp.kind}.refund`, 'puppy', fp.puppy_id, { refunded_cents: fp.refunded_cents }, { payment: fp.id, refunded_cents: obj.amount_refunded || 0 }),
      ]);
      await noticeOps(env, `A ${kindWord(fp.kind)} for ${fp.puppy_name} was refunded`, `${money(obj.amount_refunded || 0)} of the ${money(fp.amount_cents)} ${kindWord(fp.kind)} was refunded in the breeder's Stripe account. The puppy's status was not changed.`);
      result = 'refund recorded';
      break;
    }
    case 'charge.dispute.created':
    case 'charge.dispute.closed': {
      const fp = await byIntent();
      if (!fp) { result = 'unknown payment'; break; }
      const st = event.type === 'charge.dispute.created' ? 'open' : obj.status || 'closed';
      await env.DB.batch([
        env.DB.prepare('UPDATE family_payments SET dispute_status = ?, updated_at = ? WHERE id = ?').bind(st, t, fp.id),
        auditStmt(env, 'stripe', 'webhook', `${fp.kind}.dispute`, 'puppy', fp.puppy_id, null, { payment: fp.id, status: st }),
      ]);
      await noticeOps(env, `A ${kindWord(fp.kind)} for ${fp.puppy_name} is disputed`, `The family's bank opened a dispute on the ${money(fp.amount_cents)} ${kindWord(fp.kind)} (now ${st}). The breeder answers it in their own Stripe account.`);
      result = `dispute ${st}`;
      break;
    }
    default:
      break;
  }
  await env.DB.prepare('UPDATE stripe_events SET processed_at = ?, result = ? WHERE event_id = ?').bind(now(), result, event.id).run();
  return result;
}

/** The address of a puppy's Reserve page, for the export, or null when it cannot be paid for through the site. */
export function reserveUrl(env, x) {
  const origin = String(env.PORTAL_ORIGIN || '').replace(/\/+$/, '');
  if (!origin || reserveProblem(env, { ...x, is_public: 1 })) return null;
  return `${origin}/reserve/${encodeURIComponent(x.slug)}`;
}
