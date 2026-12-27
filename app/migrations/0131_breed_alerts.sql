-- Breed alerts (Alex, 2026-12-27). A family picks breeds and gets one email a day at most when a puppy of one of
-- them is listed. lib/breed-alerts.js holds the rules.
--
-- The people here are kept apart from subscribers, because an email to "everyone who has not unsubscribed" reaches
-- contacts, and picking a breed must not put a family on the news list. An unsubscribe from either side stops both.
--
-- breed_alert_people   one row per address, with its own link token and the Indiana day of its last alert
-- breed_alert_breeds   the breeds each address waits for, and since when. Only later listings match
-- breed_alert_sends    each puppy an address was sent, claimed before the email goes, so none is sent twice
-- breed_alert_signups  sign-ups a day for each breed, a count with no address. breed_id '' counts families
--
-- Both switches ship off. breed_alert_form_on shows the form on the site and lets the portal take sign-ups, and
-- breed_alert_send_on lets the daily job send. Neither is on the admin's Settings screen.
-- Every statement is safe to run twice. Generated 2026-12-27T19:27:41Z.

CREATE TABLE IF NOT EXISTS breed_alert_people (
  id         TEXT PRIMARY KEY,
  email      TEXT NOT NULL UNIQUE COLLATE NOCASE,
  token      TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL,
  last_day   TEXT
);

CREATE TABLE IF NOT EXISTS breed_alert_breeds (
  person_id  TEXT NOT NULL,
  breed_id   TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (person_id, breed_id)
);
CREATE INDEX IF NOT EXISTS breed_alert_breeds_breed ON breed_alert_breeds(breed_id);

CREATE TABLE IF NOT EXISTS breed_alert_sends (
  person_id   TEXT NOT NULL,
  puppy_id    TEXT NOT NULL,
  sent_at     TEXT NOT NULL,
  provider_id TEXT,
  PRIMARY KEY (person_id, puppy_id)
);
CREATE INDEX IF NOT EXISTS breed_alert_sends_provider ON breed_alert_sends(provider_id);

CREATE TABLE IF NOT EXISTS breed_alert_signups (
  day      TEXT NOT NULL,
  breed_id TEXT NOT NULL,
  n        INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, breed_id)
);

INSERT OR IGNORE INTO settings (key, value) VALUES
  ('breed_alert_form_on', '0'),
  ('breed_alert_send_on', '0');
