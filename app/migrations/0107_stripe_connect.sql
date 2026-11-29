-- Stripe Connect for breeders (docs/stripe-connect-plan.md, Alex 2026-11-27). A breeder links the
-- Stripe account they already have, or sets up a new one, and families pay a deposit for a puppy
-- straight into that account (a direct charge): a deposit, the balance after one, or the full price. Puppy Connection never holds the money.
--
-- No family details are kept. Stripe holds the family's name, email and phone in the breeder's
-- own account, and these tables keep only the amounts, the puppy and the state of the payment.
-- Safe to run twice: every statement is CREATE ... IF NOT EXISTS or INSERT OR IGNORE.

-- One Stripe account per kennel. how is linked (OAuth, an account the breeder already had) or
-- created (set up through Puppy Connection). Unlinking deletes the row, and the audit log keeps it.
CREATE TABLE IF NOT EXISTS breeder_stripe_accounts (
  breeder_id        TEXT PRIMARY KEY REFERENCES breeders(id),
  account_id        TEXT NOT NULL,
  how               TEXT NOT NULL CHECK (how IN ('linked','created')),
  livemode          INTEGER NOT NULL CHECK (livemode IN (0,1)),
  charges_enabled   INTEGER NOT NULL DEFAULT 0 CHECK (charges_enabled IN (0,1)),
  payouts_enabled   INTEGER NOT NULL DEFAULT 0 CHECK (payouts_enabled IN (0,1)),
  details_submitted INTEGER NOT NULL DEFAULT 0 CHECK (details_submitted IN (0,1)),
  connected_by      TEXT NOT NULL,
  connected_at      TEXT NOT NULL,
  updated_at        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS breeder_stripe_accounts_account ON breeder_stripe_accounts(account_id);

-- The one-time state value of an OAuth link, so a returning code belongs to the kennel and the
-- person that started it. Stored hashed, used once, good for 30 minutes.
CREATE TABLE IF NOT EXISTS connect_states (
  state_hash  TEXT PRIMARY KEY,
  breeder_id  TEXT NOT NULL REFERENCES breeders(id),
  email       TEXT NOT NULL COLLATE NOCASE,
  created_at  TEXT NOT NULL,
  expires_at  TEXT NOT NULL,
  used_at     TEXT
);

-- A family's payment for one puppy (deposit, full price or balance), paid on the breeder's own
-- Stripe account.
CREATE TABLE IF NOT EXISTS family_payments (
  id                       TEXT PRIMARY KEY,
  -- deposit holds the puppy, full is the whole price up front, balance is the price less a paid
  -- deposit, paid from the link the breeder sends the family (deposit_id names that deposit).
  kind                     TEXT NOT NULL DEFAULT 'deposit' CHECK (kind IN ('deposit','full','balance')),
  deposit_id               TEXT REFERENCES family_payments(id),
  -- On a paid deposit, the hash of the newest balance link. A new link replaces the old one.
  balance_token_hash       TEXT UNIQUE,
  puppy_id                 TEXT NOT NULL REFERENCES puppies(id),
  breeder_id               TEXT NOT NULL REFERENCES breeders(id),
  account_id               TEXT NOT NULL,
  livemode                 INTEGER NOT NULL CHECK (livemode IN (0,1)),
  status                   TEXT NOT NULL
                           CHECK (status IN ('creating','open','paid','expired','failed','needs_review')),
  puppy_name               TEXT NOT NULL,
  -- amount_cents is what the family paid: base_cents (deposit, price or balance) plus the card fee
  -- and the sales tax, each its own line on Stripe's page.
  amount_cents             INTEGER NOT NULL CHECK (amount_cents > 0),
  base_cents               INTEGER NOT NULL DEFAULT 0 CHECK (base_cents >= 0),
  card_fee_cents           INTEGER NOT NULL DEFAULT 0 CHECK (card_fee_cents >= 0),
  tax_cents                INTEGER NOT NULL DEFAULT 0 CHECK (tax_cents >= 0),
  fee_cents                INTEGER NOT NULL DEFAULT 0 CHECK (fee_cents >= 0),
  currency                 TEXT NOT NULL DEFAULT 'usd',
  stripe_session_id        TEXT UNIQUE,
  stripe_payment_intent_id TEXT UNIQUE,
  refunded_cents           INTEGER NOT NULL DEFAULT 0,
  dispute_status           TEXT,
  review_reason            TEXT,
  reserved                 INTEGER NOT NULL DEFAULT 0 CHECK (reserved IN (0,1)),
  created_at               TEXT NOT NULL,
  expires_at               TEXT,
  paid_at                  TEXT,
  updated_at               TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS family_payments_breeder ON family_payments(breeder_id, created_at);
CREATE INDEX IF NOT EXISTS family_payments_puppy ON family_payments(puppy_id);
CREATE INDEX IF NOT EXISTS family_payments_deposit ON family_payments(deposit_id);

-- Each kennel's choices for online payments, kept apart from the account so unlinking keeps them.
-- card_fee adds a 3% fee to credit card payments (debit and prepaid are then refused), and tax_bp
-- is the sales tax rate in hundredths of a percent, charged on a payment in full and on the
-- balance, never on a deposit, as on Teapup and Sweet Puppy Paws (2026-11-27).
CREATE TABLE IF NOT EXISTS kennel_pay_settings (
  breeder_id  TEXT PRIMARY KEY REFERENCES breeders(id),
  card_fee    INTEGER NOT NULL DEFAULT 0 CHECK (card_fee IN (0,1)),
  tax_bp      INTEGER NOT NULL DEFAULT 0 CHECK (tax_bp >= 0 AND tax_bp <= 1500),
  updated_by  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
);

-- While a family is on the payment page the puppy is held, so two families cannot both pay.
CREATE TABLE IF NOT EXISTS family_holds (
  puppy_id    TEXT PRIMARY KEY REFERENCES puppies(id),
  payment_id  TEXT NOT NULL REFERENCES family_payments(id),
  expires_at  TEXT NOT NULL
);

-- Puppy Connection's share of each deposit, in percent. 0 until Amber decides (open question).
INSERT OR IGNORE INTO settings (key, value) VALUES ('family_fee_percent', '0');
