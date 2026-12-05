-- Alex, 2026-12-05. Emails from the admin to breeders, either every approved kennel or one kennel, written
-- in the same editor as the mailing list emails and sent by the same campaigns job (lib/campaigns.js).
--
-- campaigns.audience gains 'breeders' (everyone who signs in for an approved kennel) and 'breeder' (the people
-- who sign in for one kennel). A breeder email's audience is set when its draft is made, so it can never go to
-- the mailing list, and campaign_kennel names the kennel of a one-kennel email, with the kennel name as it was
-- when the draft was made so the history still reads after an account is removed.
--
-- breeder_campaign_sends is one row per address, because the people who sign in for a kennel are not on the
-- subscribers table and one person may sign in for several kennels. The primary key on (campaign, address) is
-- what keeps a shared address to one email. No foreign key to breeders, so the retention job can remove an
-- account and then its send rows (lib/retention.js).
--
-- breeder_mail_prefs holds each breeder address's own link for stopping announcement emails. A row is made the
-- first time an email is queued for the address, and announcements_off_at set means no later breeder email goes
-- to it. Account, payment and listing emails do not read this table.
--
-- Changing the CHECK needs a table rebuild, done as migrations/0092 did it: the rows go to a plain copy, the table
-- is made again under its own name, and the rows come back. The rebuild is one "-- group" so app/ops/d1-apply.mjs
-- sends it with foreign keys deferred, because campaign_sends and campaign_picks point at campaigns. A second run
-- rebuilds the table again with the same rows.
-- Generated 2026-12-05T23:25:57Z.

CREATE TABLE IF NOT EXISTS breeder_mail_prefs (
  email                TEXT PRIMARY KEY COLLATE NOCASE,
  token                TEXT NOT NULL UNIQUE,
  created_at           TEXT NOT NULL,
  announcements_off_at TEXT
);

CREATE TABLE IF NOT EXISTS campaign_kennel (
  campaign_id TEXT PRIMARY KEY REFERENCES campaigns(id),
  breeder_id  TEXT NOT NULL,
  kennel      TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS campaign_kennel_breeder ON campaign_kennel(breeder_id);

CREATE TABLE IF NOT EXISTS breeder_campaign_sends (
  campaign_id TEXT NOT NULL REFERENCES campaigns(id),
  email       TEXT NOT NULL COLLATE NOCASE,
  name        TEXT,
  kennel      TEXT,
  breeder_id  TEXT,
  status      TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sent','failed','skipped')),
  provider_id TEXT,
  error       TEXT,
  sent_at     TEXT,
  PRIMARY KEY (campaign_id, email)
);
CREATE INDEX IF NOT EXISTS breeder_campaign_sends_pending ON breeder_campaign_sends(campaign_id, status);
CREATE INDEX IF NOT EXISTS breeder_campaign_sends_breeder ON breeder_campaign_sends(breeder_id);

PRAGMA defer_foreign_keys = true;
-- group
DROP TABLE IF EXISTS campaigns_copy;
CREATE TABLE campaigns_copy AS SELECT id, subject, body, status, created_by, created_at, updated_at, send_started_at, sent_at, total, sent_count, failed_count, audience FROM campaigns;
DROP TABLE campaigns;
CREATE TABLE campaigns (
  id              TEXT PRIMARY KEY,
  subject         TEXT NOT NULL,
  body            TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','sending','sent')),
  created_by      TEXT NOT NULL,
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  send_started_at TEXT,
  sent_at         TEXT,
  total           INTEGER NOT NULL DEFAULT 0,
  sent_count      INTEGER NOT NULL DEFAULT 0,
  failed_count    INTEGER NOT NULL DEFAULT 0,
  audience        TEXT NOT NULL DEFAULT 'subscribers' CHECK (audience IN ('subscribers','all','selected','breeders','breeder'))
);
INSERT INTO campaigns (id, subject, body, status, created_by, created_at, updated_at, send_started_at, sent_at, total, sent_count, failed_count, audience)
  SELECT id, subject, body, status, created_by, created_at, updated_at, send_started_at, sent_at, total, sent_count, failed_count, audience FROM campaigns_copy;
DROP TABLE campaigns_copy;
