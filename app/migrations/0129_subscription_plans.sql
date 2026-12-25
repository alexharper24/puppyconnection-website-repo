-- Subscription plans (Amber, 2026-12-24). Three monthly plans, each with a limit on puppies live at
-- once: Starter up to 20 for $49, Plus up to 50 for $99, Premier up to 100 for $189. The plan names,
-- limits and prices are constants in lib/plans.js, and the Stripe price ids are Worker settings.
--
-- It changes no listing or breeder shown on the site. The single listing and the listings covered by
-- a package (payment_state comped) are not touched.
--
-- The two tables are safe to run twice. The ALTER at the end runs once: a second run stops there on
-- "duplicate column name: plan_listed" and changes nothing.

-- One row per kennel that has a plan, or that Amber has given a Premier offer or her own limit.
-- plan_key and status are NULL until the kennel subscribes. status follows the Stripe subscription.
CREATE TABLE IF NOT EXISTS breeder_plans (
  breeder_id             TEXT PRIMARY KEY REFERENCES breeders(id),
  plan_key               TEXT CHECK (plan_key IN ('starter','plus','premier')),
  status                 TEXT CHECK (status IN ('active','past_due','canceled')),
  stripe_subscription_id TEXT UNIQUE,
  livemode               INTEGER NOT NULL DEFAULT 0 CHECK (livemode IN (0,1)),
  -- The end of the month already paid for. A plan that is stopping runs until then.
  current_period_end     TEXT,
  cancel_at_period_end   INTEGER NOT NULL DEFAULT 0 CHECK (cancel_at_period_end IN (0,1)),
  -- When a card first failed, cleared when it is paid. Shown in the admin before any listing comes down.
  past_due_since         TEXT,
  -- Amber turns Premier on for a kennel, and only then does its Plan page show Premier.
  premier_enabled        INTEGER NOT NULL DEFAULT 0 CHECK (premier_enabled IN (0,1)),
  -- Amber's own limit for a kennel, for above 100. NULL means the plan's limit.
  limit_override         INTEGER CHECK (limit_override > 0),
  started_at             TEXT,
  ended_at               TEXT,
  updated_at             TEXT NOT NULL
);

-- One row per plan invoice Stripe reports paid, for plan income a month in the admin.
CREATE TABLE IF NOT EXISTS plan_invoices (
  stripe_invoice_id TEXT PRIMARY KEY,
  breeder_id        TEXT NOT NULL REFERENCES breeders(id),
  plan_key          TEXT,
  amount_cents      INTEGER NOT NULL,
  livemode          INTEGER NOT NULL DEFAULT 0 CHECK (livemode IN (0,1)),
  paid_at           TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS plan_invoices_paid ON plan_invoices(paid_at);
CREATE INDEX IF NOT EXISTS plan_invoices_breeder ON plan_invoices(breeder_id);

-- 1 on a puppy listed under the kennel's plan, with no payment of its own. A live one uses a place.
ALTER TABLE puppies ADD COLUMN plan_listed INTEGER NOT NULL DEFAULT 0 CHECK (plan_listed IN (0,1));
