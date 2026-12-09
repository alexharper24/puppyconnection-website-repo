-- Alex, 2026-12-09. Named mailing lists, so Amber can keep the breeders she imports apart from the family list
-- and email each list on its own.
--
-- mailing_lists holds each list's name and when it was made. 'family' is the family mailing list, the people who
-- signed up on the site plus the October import, and it stays the default for every sign-up and import.
--
-- Each subscriber belongs to one list (subscribers.list_id), and everyone already there stays on the family list
-- through the column's default. An address is still one row, so an unsubscribe from any email stops every mailing
-- list email to it. No REFERENCES on the new column, because SQLite refuses a REFERENCES column added with a
-- default other than NULL while foreign keys are on, so lib/lists.js checks a list exists before writing it.
--
-- campaigns.list_id is the list a mailing list email goes to, NULL meaning the family list. A breeder email
-- leaves it NULL and never reads it.
--
-- This runs once. A second run stops on "duplicate column name: list_id" after the two guarded statements, which
-- change nothing the second time.
-- Generated 2026-12-09T16:38:47Z.

CREATE TABLE IF NOT EXISTS mailing_lists (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at TEXT NOT NULL,
  created_by TEXT
);
INSERT OR IGNORE INTO mailing_lists (id, name, created_at, created_by) VALUES ('family', 'Family mailing list', '2026-12-09T16:38:47Z', NULL);

ALTER TABLE subscribers ADD COLUMN list_id TEXT NOT NULL DEFAULT 'family';
ALTER TABLE campaigns ADD COLUMN list_id TEXT;
CREATE INDEX IF NOT EXISTS subscribers_list ON subscribers(list_id, status);
