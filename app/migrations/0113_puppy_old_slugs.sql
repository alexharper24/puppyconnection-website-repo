-- 0113 Old puppy addresses (2026-12-11). A puppy's page address now follows her name. Amber found
-- a link reading Aurora that opened Ainsley, because Duplicate made "Aurora copy", saved its
-- address from that name, and the address stayed when the copy was renamed Ainsley. Each address
-- a puppy had while on the site is kept here, so the build forwards it to her current page with a
-- 301 (lib/store.js puppySlugStmts, build/generate.mjs). Schema only, safe to run twice.
CREATE TABLE IF NOT EXISTS puppy_old_slugs (
  slug       TEXT PRIMARY KEY,
  puppy_id   TEXT NOT NULL REFERENCES puppies(id),
  created_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS puppy_old_slugs_puppy ON puppy_old_slugs (puppy_id);
