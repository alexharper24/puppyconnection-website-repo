-- Amber, 2026-12-24. Automated listing: a kennel whose own website has an owner editor lists a puppy on Puppy
-- Connection from that editor, and the editor keeps the listing's price, availability and photos current
-- (lib/autolist.js). Teapup and Sweet Puppy Paws are the first two.
--
-- listing_keys holds one key per kennel, as its SHA-256 only. The admin issues a key and can switch it off.
--
-- source_id is the editor's own id for a record: the puppy's id, the file name of a photo or a health paper,
-- and the id of a parent a send made. Each unique index refuses a second record with the same id in the same
-- kennel, puppy or parent, so sending twice never makes two. A record made by hand has no source_id.
--
-- No row changes. This runs once. A second run stops on "duplicate column name: source_id" after the guarded
-- CREATE TABLE, and the transaction leaves the database as the first run left it.
-- Generated 2026-12-24T22:10:00Z.

CREATE TABLE IF NOT EXISTS listing_keys (
  id           TEXT PRIMARY KEY,
  breeder_id   TEXT NOT NULL REFERENCES breeders(id),
  key_hash     TEXT NOT NULL UNIQUE,
  created_at   TEXT NOT NULL,
  created_by   TEXT NOT NULL,
  last_used_at TEXT,
  revoked_at   TEXT,
  revoked_by   TEXT
);
CREATE INDEX IF NOT EXISTS listing_keys_breeder ON listing_keys(breeder_id, created_at);

ALTER TABLE puppies ADD COLUMN source_id TEXT;
ALTER TABLE photos ADD COLUMN source_id TEXT;
ALTER TABLE documents ADD COLUMN source_id TEXT;
ALTER TABLE parent_dogs ADD COLUMN source_id TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS puppies_source ON puppies(breeder_id, source_id) WHERE source_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS photos_source ON photos(puppy_id, source_id) WHERE source_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS documents_source ON documents(parent_id, source_id) WHERE source_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS parent_dogs_source ON parent_dogs(breeder_id, source_id) WHERE source_id IS NOT NULL;
