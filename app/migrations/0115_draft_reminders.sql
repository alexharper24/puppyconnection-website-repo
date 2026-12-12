-- Amber via Alex, 2026-12-12. A reminder email to breeders whose puppies are saved as drafts, because a draft is
-- not on the site until it is paid for. lib/drafts.js sends it from the daily job: the first after a draft is
-- draft_reminder_first_days old, then every draft_reminder_repeat_days while any draft remains.
--
-- draft_reminders is one row per kennel, claimed before any email goes, so a kennel never gets two reminders in
-- one repeat window and a rerun of the job sends nothing twice. No foreign key to breeders, so the retention job
-- can remove a closed account and then its row.
--
-- draft_reminder_stops holds each address that turned these reminders off, from the stop link in the email or
-- the toggle on the portal's Account page. The stop link reuses the address's token in breeder_mail_prefs
-- (migrations/0108), and turning reminders off does not touch announcement emails.
--
-- The switch ships off. Alex turns draft_reminder_on to 1 in the admin after the dry run.
-- Every statement is safe to run twice. Generated 2026-12-12T13:44:48Z.

CREATE TABLE IF NOT EXISTS draft_reminders (
  breeder_id    TEXT PRIMARY KEY,
  first_sent_at TEXT NOT NULL,
  last_sent_at  TEXT NOT NULL,
  sends         INTEGER NOT NULL DEFAULT 1,
  last_puppies  INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS draft_reminder_stops (
  email      TEXT PRIMARY KEY COLLATE NOCASE,
  stopped_at TEXT NOT NULL
);

INSERT OR IGNORE INTO settings (key, value) VALUES
  ('draft_reminder_on', '0'),
  ('draft_reminder_first_days', '2'),
  ('draft_reminder_repeat_days', '7');
