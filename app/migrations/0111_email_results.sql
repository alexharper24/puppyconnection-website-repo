-- Alex, 2026-12-10. What happened to each list and breeder email after it was sent: how many were delivered,
-- bounced, reported as spam, opened and clicked, and how many people unsubscribed from it.
--
-- Resend reports each of these to the portal's /resend/webhook (lib/email-results.js), naming the message by the id
-- it gave when the email was sent, which campaign_sends.provider_id and breeder_campaign_sends.provider_id hold.
-- An unsubscribe or stop link names the email it came in, so an unsubscribe counts against that email too.
--
-- campaign_events is one row per message and kind, so a person who opens an email five times counts once, and
-- Resend sending the same notice twice changes nothing. It holds no address, so it stays when the retention job
-- removes the send rows of someone who unsubscribed (lib/retention.js). campaign_results holds the counts, made
-- when an email starts sending, so an email sent before this migration shows no figures rather than zeros.
--
-- Safe to run twice: every statement is CREATE ... IF NOT EXISTS. The site does not show these, so no publish marker.
-- Generated 2026-12-10T00:00:00Z.

CREATE TABLE IF NOT EXISTS campaign_results (
  campaign_id  TEXT PRIMARY KEY REFERENCES campaigns(id),
  delivered    INTEGER NOT NULL DEFAULT 0,
  bounced      INTEGER NOT NULL DEFAULT 0,
  complained   INTEGER NOT NULL DEFAULT 0,
  opened       INTEGER NOT NULL DEFAULT 0,
  clicked      INTEGER NOT NULL DEFAULT 0,
  unsubscribed INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS campaign_events (
  campaign_id TEXT NOT NULL,
  provider_id TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('delivered','bounced','complained','opened','clicked','unsubscribed')),
  at          TEXT NOT NULL,
  PRIMARY KEY (provider_id, kind)
);
CREATE INDEX IF NOT EXISTS campaign_events_campaign ON campaign_events(campaign_id);

CREATE INDEX IF NOT EXISTS campaign_sends_provider ON campaign_sends(provider_id);
CREATE INDEX IF NOT EXISTS breeder_campaign_sends_provider ON breeder_campaign_sends(provider_id);
