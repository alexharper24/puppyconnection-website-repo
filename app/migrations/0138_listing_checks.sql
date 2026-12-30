-- Checks that ask before a likely mistake is saved (Alex, 2026-12-30, lib/checks.js).
--   puppies.source_status   the status the kennel's own website editor sent last (available, pending or
--                           placed), so a listing that says something else can be pointed out.
--   photos.shared_with      the other puppy that already had this exact photo when it was added anyway.
--                           Cleared when Puppy Connection says the photos are right.
--   listing_keys.editor_url where the kennel's editor is, for the link in the message.
--
-- The three ALTER lines run once. SQLite has no IF NOT EXISTS for a column, so a second run stops at the
-- first of them and changes nothing. The updates after them only fill what is empty.
ALTER TABLE puppies ADD COLUMN source_status TEXT CHECK (source_status IN ('available','pending','placed'));
ALTER TABLE photos ADD COLUMN shared_with TEXT;
ALTER TABLE listing_keys ADD COLUMN editor_url TEXT;

-- The editor's last word on each puppy it sent, from the audit log. A first send is always available.
UPDATE puppies SET source_status = COALESCE(
    (SELECT json_extract(a.after_json, '$.availability') FROM audit_log a
      WHERE a.entity = 'puppy' AND a.entity_id = puppies.id AND a.actor = 'automated listing'
        AND a.action IN ('puppy.create', 'puppy.update') AND json_extract(a.after_json, '$.availability') IS NOT NULL
      ORDER BY a.id DESC LIMIT 1), 'available')
 WHERE source_id IS NOT NULL AND source_status IS NULL;

-- The three kennels with a key today. Teapup and Sweet Puppy Paws share one editor.
UPDATE listing_keys SET editor_url = 'https://admin.teapup.com' WHERE editor_url IS NULL AND revoked_at IS NULL
   AND breeder_id IN (SELECT breeder_id FROM breeder_profiles WHERE website_url LIKE '%teapup.com%' OR website_url LIKE '%sweetpuppypaws.net%');
UPDATE listing_keys SET editor_url = 'https://admin.blessyourpawspuppies.com' WHERE editor_url IS NULL AND revoked_at IS NULL
   AND breeder_id IN (SELECT breeder_id FROM breeder_profiles WHERE website_url LIKE '%blessyourpawspuppies.com%');
