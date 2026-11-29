---
batch: stripe-connect-for-breeders
asked_by: "Alex, 2026-11-27: Stripe Connect integration for breeders, two breeders already have Stripe accounts"
priced: "Gate 1 piece, $225 with the settling call (hs-proposals/puppyconnection/2026-11-12-menu-reprice-batch.md)"
status: plan, waiting on answers
platform_read_2026_11_27:   # read-only in Alex's Chrome, Stripe account acct_1UT0m7CVXPZ95g1D
  setup: "Connect setup complete, in live and in the sandbox"
  connected_accounts: "None, in live or in the sandbox"
  funds_flow: "Sellers collect payments directly (direct charges)"
  negative_balance_liability: "Stripe, acknowledgment shown as Unacknowledged"
  fee_collection: "Stripe"
  account_creation: "Onboarding hosted by Stripe"
  dashboard: "Express Dashboard (the November 26 note said none; the live setting wins)"
  seller_compliance: "Stripe, optional acknowledgment not given"
database_read_2026_11_27: "Production D1: no puppy has a deposit link set, and no table holds a Stripe account id for a breeder"
open:
  - {id: sc-balance-price, blocked_on: alex, item: "Whether balance and full-price payments change the $225 price. Built on Alex's go-ahead, 2026-11-28"}
  - {id: sc-link-who, blocked_on: amber, item: "Amber manages both accounts, so she links each one herself: Manage as this breeder in the admin, then Link my Stripe account on the Account page, signing in to that breeder's Stripe"}
  - {id: sc-q-testing, blocked_on: alex, item: "Where to test, since staging was retired at launch"}
  - {id: sc-ack, blocked_on: amber, item: "Acknowledge negative balance liability on the Connect platform profile, if Stripe asks for it before the first live account"}
  - {id: sc-fee-notice, blocked_on: amber, item: "A kennel that turns on the 3% card fee must tell Stripe in writing 30 days before (Visa rule 5.5.1.5), and Amber does this for the two kennels she manages if she wants the fee. Each kennel enters its own sales tax rate"}
  - {id: sc-keys, blocked_on: alex, item: "Test and live Connect webhook endpoints and their signing secrets, and the restricted key, set as Worker secrets"}
  - {id: sc-wording, blocked_on: alex, item: "Seller statement, terms and the 'Families pay you there, never Puppy Connection' hint need new wording once families pay through the site (gates batch o4)"}
closed:
  - {id: sc-q-cut, closed: 2026-11-28, evidence: "Luke Blakeslee's reply to Alex, 2026-11-28: no share, breeders receive the full amount less Stripe's fee. family_fee_percent stays 0"}
  - {id: sc-q-amount, closed: 2026-11-28, evidence: "Luke Blakeslee's reply, 2026-11-28: deposit, balance and full price all available"}
  - {id: sc-q-managed, closed: 2026-11-28, evidence: "Luke Blakeslee's reply, 2026-11-28: the two accounts are Premier Paw Pals and Little Paws Canine, Amber and Luke manage them and want to stay as hands off as possible"}
  - {id: sc-q-breeders, closed: 2026-11-28, evidence: "Same reply, Premier Paw Pals and Little Paws Canine"}
  - {id: sc-oauth, closed: 2026-11-27, evidence: "Claude, at Alex's direction in his Chrome: OAuth for Stripe Dashboard accounts turned on in the sandbox and live, each with one default redirect URI, read back on screen after saving"}
oauth:   # client ids are public identifiers, not secrets
  test_client_id: ca_VTyoo55jxZD0wBfneQZkVFwnvt50lo05
  test_redirect: http://localhost:8787/stripe/connect/oauth-return
  live_client_id: ca_VTyoku5nvccRStpNpUFcTAFZCa5Dj8ZH
  live_redirect: https://portal.puppy-connection.com/stripe/connect/oauth-return
  note: "The portal route must be exactly /stripe/connect/oauth-return. A hosted staging portal would need its own redirect added in the sandbox"
decisions:
  - {date: 2026-11-27, by: Alex, decision: "The portal offers both: link an existing Stripe account, or set up a new one"}
  - {date: 2026-11-28, by: Alex, decision: "Refunds and disputes are handled by the breeder in their own Stripe account, unless Amber manages that breeder's Stripe for them. Puppy Connection does not step in"}
  - {date: 2026-11-28, by: Alex, decision: "Puppy Connection is not expected to take a share, to be confirmed by Amber. The terms need no change, because the money goes straight to the breeder and Puppy Connection stays out of the sale"}
  - {date: 2026-11-28, by: Claude, decision: "Families pay by card, Apple Pay or Google Pay only, as on Bless Your Paws. Stated in the proposal, not asked"}
  - {date: 2026-11-27, by: Alex, decision: "Amber set up the two breeders' existing Stripe accounts herself as full accounts, so they can be linked by OAuth"}
  - {date: 2026-11-27, by: Claude, decision: "Every breeder account has the full Stripe Dashboard. New ones are created through the API with controller.stripe_dashboard.type full, losses and fees on the account, so linked and new accounts behave the same and the breeder handles refunds and disputes in their own dashboard. A connected account's dashboard type cannot change after it is created (docs.stripe.com/connect/migrate-to-controller-properties)"}
  - {date: 2026-11-28, by: Amber (via Luke), decision: "Families can pay a deposit, the balance after a deposit, or the full price. No share is kept"}
  - {date: 2026-11-28, by: Claude, decision: "Proposed design for balance and full price, waiting on sc-balance. Full price is a Pay in full button beside Reserve, for the puppy's listed price, and marks the puppy pending like a deposit. The balance is the listed price less the deposit paid, paid from a private link the breeder copies from the paid deposit in their portal and sends the family, because the site keeps no family details and cannot find the family itself"}
tasks:
  - {id: t1, status: done, item: "Migration 0107 (written as 0105, renumbered 2026-11-29 because main took 0105 and 0106): breeder_stripe_accounts, connect_states, family_payments, family_holds, family_fee_percent setting", evidence: "rehearse_migration.py on production-2026-11-28-pre0104.sql, 2026-11-28: run 1 adds 4 empty tables and 1 setting, run 2 changes nothing, 0 foreign key violations. Not applied to production"}
  - {id: t2, status: done, item: "Portal: Take deposits online card on Account, link by OAuth or set up a new full-Dashboard account, Stripe's return addresses, unlink", files: "lib/connect.js, portal/worker.js, portal/public/portal.js"}
  - {id: t3, status: done, item: "Reserve page on the portal, deposit Checkout Session on the breeder's account with a 31-minute hold, Reserve button on the puppy page", files: "lib/connect.js, portal/worker.js, lib/shape.js, build/generate.mjs"}
  - {id: t4, status: done, item: "Connect webhook /stripe/connect-webhook: account.updated, account.application.deauthorized, checkout completed and expired, charge.refunded, disputes"}
  - {id: t5, status: done, item: "A paid deposit marks the puppy pending and emails the breeder (family_deposit) and info@ (noticeOps)"}
  - {id: t6, status: done, item: "Admin Payments screen lists deposits paid to breeders and the kennels taking them; the share is an admin setting"}
  - {id: t7, status: done, item: "dev/connect-test.mjs against the practice Stripe", evidence: "43 passed, 0 failed, 2026-11-28"}
  - {id: t8, status: done, item: "One end-to-end run in Stripe test mode, portal on port 8787 with PAYMENTS_MODE=stripe (set back to sim afterward)", evidence: "2026-11-29, test account acct_1UhCl0E2fVKN9lNY created through Accounts v2 and onboarded by Alex: deposit on Juniper $309.00 ($300 + $9 fee, no tax), payment in full on Hazel $1,653.15 ($1,500 + $45 fee + $108.15 tax), balance on Juniper $1,344.15 ($1,200 + $36 fee + $108.15 tax), each paid with the 4242 test card. Stripe line items match, family_payments rows paid with a payment intent, both puppies pending, breeder emails sent. connect-test 75 passed afterward in sim mode, email-html 308. The OAuth link was tried and linked the 2014 Puppy Connection account, then unlinked. Not checked: the family's browser following the 303 from the Reserve page to checkout.stripe.com, because the Chrome extension did not follow it, so the Stripe pages were opened from the session's url"}
  - {id: t12, status: done, item: "Stripe refuses POST /v1/accounts for a new Connect platform ('Stripe no longer recommends Accounts v1 for new Connect integrations'), so createAccount posts to /v2/core/accounts (dashboard full, identity.country us, merchant card_payments requested, fees and losses collected by Stripe) and accountLink to /v2/core/account_links (use_case account_onboarding with refresh_url and return_url, no configurations field, which Stripe rejects). Status checks and Checkout stay on v1, which works on v2 accounts. A Stripe refusal shows the breeder a plain sentence and sends Stripe's words to info@", files: "lib/connect.js", evidence: "2026-11-29 test mode with API version 2026-09-30.endive"}
  - {id: t11, status: done, item: "No amounts on the family's buttons (Alex, 2026-11-28): the puppy page says Reserve <name>, the Reserve page Place a deposit and Pay in full, the balance page Pay the balance, and Stripe's page shows the amount. Card fee and sales tax as on Teapup and Sweet Puppy Paws, chosen per kennel on the Account card (kennel_pay_settings in 0107): 3% on credit cards before tax with debit and prepaid refused, tax on price plus fee for in full and balance, none on a deposit, balance = in-full total less the deposit paid. Checkout is card only with Apple Pay and Google Pay, no Link", evidence: "2026-11-28: connect-test 75 passed 0 failed, including the Teapup $2,000 figures ($2,204.20 in full, $687.01 deposit, $1,517.19 balance); admin-features 173, email-html 308. 0107 (then 0105) rehearsed again: 5 empty tables and 1 setting, run 2 changes nothing, 0 foreign key violations. Reserve page checked on screen"}
  - {id: t9, status: done, item: "Merge to main, apply 0107 to production through d1-apply.mjs, deploy portal and admin", evidence: "2026-11-29: PR 214 merged as 4767151. Backup production-2026-11-29-pre0107.sql downloaded (10.8 MB), rehearsed twice (run 1 adds 5 empty tables and 1 setting, run 2 changes nothing, 0 foreign key violations), applied in 1 batch, read back 5 tables, family_fee_percent 0 and the 6 payment columns. Portal version 43d9fab2 and admin 55d01bf5 deployed from main, live portal serves portal.js?v=63"}
  - {id: t13, status: done, item: "Connect webhook in Stripe live mode and its signing secret on the portal Worker", evidence: "2026-11-29: destination puppy-connection-portal-connect (we_1UhF7LCVXPZ95g1DG7OSKVME) on the platform account, events from connected accounts, snapshot, 2026-09-30.endive, six events, to https://portal.puppy-connection.com/stripe/connect-webhook. Alex set STRIPE_CONNECT_WEBHOOK_SECRET with wrangler secret put. The live endpoint answers an unsigned call 400 Stale Stripe signature instead of 404. Not yet proved by a signed event, which Amber's live payment gives. For v2-created accounts Stripe sends account status events to the platform's own destination, so their status refreshes when the breeder opens the Account card"}
  - {id: t14, status: pending, blocked_on: amber, item: "One live payment with a breeder Amber set up, refunded afterward, to confirm the family's browser follows the Reserve page to Stripe and back"}
  - {id: t10, status: done, item: "Balance and full-price payments: kind, deposit_id and balance_token_hash on family_payments (folded into 0107, not yet applied), Pay a deposit and Pay the full price on the Reserve page, Get balance link per paid deposit on the portal Account card, /reserve/balance/<token> page, emails and admin list name the kind. An operator managing a kennel can link its Stripe account, because Amber manages two kennels' accounts", evidence: "2026-11-28: connect-test 67 passed 0 failed (adds full price, balance, link replacement, cross-kennel refusal, operator link), admin-features 173 passed, email-html 308 passed. 0105 rehearsed on production-2026-11-28-pre0104.sql: run 1 adds 4 empty tables and 1 setting, run 2 changes nothing, 0 foreign key violations. Reserve page checked on screen. The Account card's payment list was not checked on screen"}
known_limits:
  - "A family who starts a deposit and leaves without canceling holds the puppy until Stripe's 30-minute session ends. Starting a deposit is rate limited per address with the sign-in limiter"
  - "A refund in the breeder's Stripe is recorded and Puppy Connection is told, and the puppy stays pending until the breeder changes it"
---

# Stripe Connect for breeders, build plan

## What exists today

The listing fee runs through `lib/payments.js`, a Checkout Session on Puppy Connection's own
account with holds, fulfillment, refunds and a signed webhook at `/stripe/webhook`. Families pay
breeders outside the site through the optional deposit link on each puppy, and no puppy in
production uses it yet. The generator shows "Place a deposit with the breeder" when the link is
set (`build/generate.mjs:1096`). Puppies already carry `deposit_cents`.

## How it will work

A breeder opens Get paid online in the portal and either links the Stripe account they already
have or starts Stripe's own sign-up for a new one. Stripe collects
their identity and bank, and Puppy Connection never sees either. The portal stores only the
account id and whether Stripe says it can take payments.

Once that account can take payments, each available puppy page shows a Reserve button. The
button calls the portal Worker, which holds the puppy for 30 minutes and opens Stripe Checkout
on the breeder's own account. The family pays the breeder directly, and the charge, payout,
refund and dispute all sit in the breeder's Stripe account. Puppy Connection's share, if Amber
wants one, comes off as an application fee.

When Stripe confirms the payment, the puppy changes to reserved, the site publishes, and the
breeder and Amber each get an email. The family's name and email stay in Stripe. The database
keeps the session id, amount, fee and status, so no family details reach D1 or the public repo.

## Build steps

1. **Migration.** Add `breeder_stripe_accounts` (breeder, account id, can take payments, payouts
   on, details submitted, updated) and `family_payments` (puppy, breeder, account, session,
   payment intent, amount, fee, status). Reuse `puppy_holds` with a nullable checkout so a family
   hold and a listing hold cannot both claim a puppy. Run through the d1-migration checklist.
2. **Portal.** Get paid online offers two buttons, and only the main contact of a kennel can use
   them.
   - **Link my Stripe account.** Send the breeder to Stripe's OAuth page with `scope=read_write`
     and a one-time `state` tied to the session, then exchange the code (single use, five
     minutes) at `connect.stripe.com/oauth/token` for the account id. An account another platform
     controls cannot be linked, so the portal shows Stripe's refusal in plain words.
   - **Set up a new Stripe account.** Create the account through Accounts v2
     (`/v2/core/accounts`), because Stripe refuses v1 account creation for a new Connect
     platform, with the full Stripe Dashboard, then send the breeder to a Stripe-hosted account
     link (`/v2/core/account_links`) and handle its return and refresh addresses.
   Both end at the same status card, with a link to the breeder's own Stripe Dashboard for
   payouts and refunds, and an Unlink button that calls `oauth/deauthorize` for a linked account.
3. **Pay button.** A new route on the portal Worker, because the site is static. It checks the
   puppy is available, the account can take payments and the amount is set, then creates the
   Checkout Session with the `Stripe-Account` header. Card, Apple Pay and Google Pay only.
4. **Connect webhook.** A second endpoint, `/stripe/connect-webhook`, with its own signing
   secret, for `account.updated`, `checkout.session.completed`, `checkout.session.expired`,
   `charge.refunded` and `charge.dispute.created`. It shares the event log and idempotency of the
   listing webhook.
5. **Reserved and emails.** Fulfillment marks the puppy reserved, sets the publish marker and
   sends the two emails. A refund returns the puppy to available only when the breeder chooses.
6. **Admin.** The Payments screen gains a family payments list with breeder, puppy, amount,
   share and status.
7. **Tests.** Simulated provider tests in `dev/` first, as the listing fee had, then one run in
   Stripe test mode with a test connected account.

## Who does what

Claude writes and tests the code, runs the migration and deploys portal and admin from main.
Alex creates the webhook endpoints in Stripe and sets the secrets on the Workers. Amber
acknowledges anything on the platform profile that needs the owner, and answers the business
questions. Breeders complete their own Stripe sign-up.
