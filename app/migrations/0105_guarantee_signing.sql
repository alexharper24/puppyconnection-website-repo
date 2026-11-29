-- Health guarantees families sign (Alex, 2026-11-27, approved by the client 2026-11-28).
--
-- breeder_guarantees holds each kennel's one health guarantee, the breeder's own document, kept in R2
-- under guarantee/<breeder id>/. It covers every puppy the kennel lists. visibility says whether
-- families can read it on the site, and only public_guarantees reaches the site.
--
-- guarantee_signings is one private signing link the breeder sent a family for one puppy. The
-- guarantee is copied to signed/<breeder id>/<id>.<ext> when the link is sent, with its SHA-256, so a
-- later replacement never changes what the family read. The link's token is stored only as its hash.
-- signed_copy_key is the copy with the signature page added, for a PDF the page could be added to.
-- An unsigned row is deleted when canceled or 30 days after it was sent (lib/retention.js), and every
-- row goes with the account when it closes. The family's name and email are never in the audit log.
--
-- New tables and a new view only, so no existing row or data file changes.

CREATE TABLE IF NOT EXISTS breeder_guarantees (
  breeder_id   TEXT PRIMARY KEY REFERENCES breeders(id),
  title        TEXT NOT NULL,
  visibility   TEXT NOT NULL DEFAULT 'private' CHECK (visibility IN ('public','private')),
  r2_key       TEXT NOT NULL UNIQUE,
  content_type TEXT NOT NULL,
  bytes        INTEGER NOT NULL,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS guarantee_signings (
  id              TEXT PRIMARY KEY,
  breeder_id      TEXT NOT NULL REFERENCES breeders(id),
  puppy_id        TEXT NOT NULL,
  puppy_name      TEXT NOT NULL,
  business_name   TEXT NOT NULL,
  family_name     TEXT NOT NULL,
  family_email    TEXT NOT NULL COLLATE NOCASE,
  token_hash      TEXT NOT NULL UNIQUE,
  r2_key          TEXT NOT NULL UNIQUE,
  content_type    TEXT NOT NULL,
  bytes           INTEGER NOT NULL,
  sha256          TEXT NOT NULL,
  signed_copy_key TEXT,
  sent_at         TEXT NOT NULL,
  sent_by         TEXT NOT NULL,
  expires_at      TEXT NOT NULL,
  signed_name     TEXT,
  signed_at       TEXT,
  FOREIGN KEY (puppy_id, breeder_id) REFERENCES puppies (id, breeder_id)
);
CREATE INDEX IF NOT EXISTS guarantee_signings_breeder ON guarantee_signings(breeder_id);
CREATE INDEX IF NOT EXISTS guarantee_signings_puppy ON guarantee_signings(puppy_id);

DROP VIEW IF EXISTS public_guarantees;
CREATE VIEW public_guarantees AS
SELECT g.breeder_id, g.title, g.content_type, g.r2_key
FROM breeder_guarantees g
WHERE g.visibility = 'public' AND g.breeder_id IN (SELECT breeder_id FROM public_breeders);
